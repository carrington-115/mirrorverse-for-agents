import type { Database } from "@mirrorverse/db";
import { schema, eq } from "@mirrorverse/db";
import { centsToCredits } from "@mirrorverse/agent";
import { env } from "@mirrorverse/env/backend";

import { appError, ErrCode } from "../../lib/errors";
import { assertDocumentModelsAllowed } from "../billing/model-access";
import { markWorkflowDeployed } from "../workflows/repo";

import { compileToVapiAssistant } from "./compile";
import {
  createAssistant,
  updateAssistant,
  deleteAssistant,
  importTwilioNumber,
  bindAssistantToNumber,
  unbindAssistantFromNumber,
  deleteVapiPhoneNumber,
} from "./providers/vapi";
import {
  loadTwilioCreds,
  searchAvailableNumbers,
  purchaseNumber,
  fetchAndConfigureExistingNumber,
  releaseNumber as releaseTwilioNumber,
  TwilioNumberRaceError,
  type TwilioCreds,
} from "./providers/twilio";
import * as repo from "./repo";
import { assertCanBuyNumber, assertCanUseVoiceAgent } from "./plan-access";
import type { VoiceAgentNode, WorkflowDocument } from "@mirrorverse/types";

import type {
  SearchNumbersInput,
  BuyNumberInput,
  ReleaseNumberInput,
  ActivateVoiceInput,
  DeactivateVoiceInput,
  GetVoiceAgentInput,
  ListVoiceCallsInput,
  ListCallsByPhoneInput,
} from "./inputs";

interface WorkspaceCtx {
  readonly db: Database;
  readonly workspaceId: string;
  readonly userId: string;
}

type VoiceAgentRow = NonNullable<
  Awaited<ReturnType<typeof repo.getVoiceAgentByWorkflow>>
>;

interface VersionToDeploy {
  readonly id: string;
  readonly document: WorkflowDocument;
}

// Compiles a version for Vapi. Throws a typed error if the version can't run
// there, so callers do this before they change anything.
function compileVersion(workflowName: string, version: VersionToDeploy) {
  const nodeRaw = version.document.nodes.find(
    (n) => n.type === "ai.voice_agent",
  );
  if (!nodeRaw) {
    throw appError(ErrCode.BadInput, "Workflow has no voice agent node");
  }
  // All voice-agent config lives in params; cast to the typed interface.
  const node = nodeRaw.params as unknown as VoiceAgentNode;
  const payload = compileToVapiAssistant(
    node,
    `${env.BACKEND_URL}/api/voice/webhook`,
    workflowName,
  );
  const values = {
    workflowVersionId: version.id,
    direction: node.direction,
    voiceId: node.voiceEntry.voiceId,
    model: node.modelConnection.model,
    systemPrompt: node.modelConnection.systemPrompt,
    firstMessage: node.firstMessage,
    endCallPhrases: [...node.endCallPhrases],
    maxDurationSec: node.maxDurationSec,
    enabled: true,
    voiceConfig: node,
  };
  return { payload, values };
}

type CompiledVersion = ReturnType<typeof compileVersion>;

// Brings the workflow's one assistant up to date, creating it only when Vapi
// has none. `afterSave` runs while a newly created assistant can still be
// removed again, so a failure doesn't leave an orphan behind at Vapi.
async function saveAssistant(
  ctx: WorkspaceCtx,
  workflowId: string,
  existing: VoiceAgentRow | null,
  { payload, values }: CompiledVersion,
  afterSave: (agent: VoiceAgentRow) => Promise<void>,
): Promise<VoiceAgentRow> {
  // Deactivating deletes the assistant, so a disabled agent needs a new one.
  if (
    existing?.enabled &&
    (await updateAssistant(existing.externalAssistantId, payload))
  ) {
    const agent = await repo.updateVoiceAgent(ctx.db, existing.id, values);
    if (!agent) throw appError(ErrCode.NotFound, "Voice agent not found");
    await afterSave(agent);
    return agent;
  }

  const { id: externalAssistantId } = await createAssistant(payload);
  try {
    const agent = existing
      ? await repo.updateVoiceAgent(ctx.db, existing.id, {
          ...values,
          externalAssistantId,
        })
      : await repo.insertVoiceAgent(ctx.db, {
          ...values,
          workspaceId: ctx.workspaceId,
          workflowId,
          provider: "vapi",
          externalAssistantId,
        });
    if (!agent) throw appError(ErrCode.NotFound, "Voice agent not found");

    // Numbers the agent already had still point at the assistant it replaced.
    if (existing) {
      for (const num of await repo.listNumbersForAgent(ctx.db, existing.id)) {
        await bindAssistantToNumber(num.vapiPhoneNumberId, externalAssistantId);
      }
    }
    await afterSave(agent);
    return agent;
  } catch (err) {
    await deleteAssistant(externalAssistantId).catch(() => {
      // Keep the original error; the assistant is left for manual clean-up.
    });
    throw err;
  }
}

export const voiceService = {
  // ── Phone numbers ─────────────────────────────────────────────────────────

  async searchNumbers(ctx: WorkspaceCtx, input: SearchNumbersInput) {
    const creds = await loadTwilioCreds(
      ctx.db,
      input.source,
      input.connectionId ?? null,
    );
    return searchAvailableNumbers(creds, {
      countryCode: input.countryCode,
      areaCode: input.areaCode,
      contains: input.contains,
      voiceEnabled: input.voiceEnabled,
      limit: input.limit,
    });
  },

  async buyNumber(ctx: WorkspaceCtx, input: BuyNumberInput) {
    await assertCanBuyNumber(ctx.db, ctx.workspaceId);
    const creds = await loadTwilioCreds(
      ctx.db,
      input.source,
      input.connectionId ?? null,
    );
    const webhookBaseUrl = env.BACKEND_URL;

    let twilioResult;
    try {
      twilioResult = await purchaseNumber(
        creds,
        input.phoneNumber,
        webhookBaseUrl,
      );
    } catch (err) {
      if (err instanceof TwilioNumberRaceError) {
        throw appError(ErrCode.Conflict, "number_taken");
      }
      throw err;
    }

    const vapiNumber = await importTwilioNumber(twilioResult.e164, creds);

    return repo.insertPhoneNumber(ctx.db, {
      workspaceId: ctx.workspaceId,
      e164: twilioResult.e164,
      twilioSid: twilioResult.twilioSid,
      vapiPhoneNumberId: vapiNumber.id,
      source: input.source,
      connectionId: input.connectionId ?? null,
      status: "active",
      capabilities: twilioResult.capabilities,
      monthlyCostCents: 100,
    });
  },

  async listNumbers(ctx: WorkspaceCtx) {
    return repo.listPhoneNumbers(ctx.db, ctx.workspaceId);
  },

  async releaseNumber(ctx: WorkspaceCtx, input: ReleaseNumberInput) {
    const num = await repo.getPhoneNumber(
      ctx.db,
      ctx.workspaceId,
      input.phoneNumberId,
    );
    if (!num) throw appError(ErrCode.NotFound, "Phone number not found");

    const creds = await loadTwilioCreds(
      ctx.db,
      num.source as "managed" | "byo",
      num.connectionId,
      num.byoTwilioCredId,
    );
    await unbindAssistantFromNumber(num.vapiPhoneNumberId);
    await deleteVapiPhoneNumber(num.vapiPhoneNumberId);
    await releaseTwilioNumber(creds, num.twilioSid);
    await repo.updatePhoneNumber(ctx.db, input.phoneNumberId, {
      status: "released",
      releasedAt: new Date(),
      voiceAgentId: null,
    });

    return { id: input.phoneNumberId };
  },

  // ── Voice agents ──────────────────────────────────────────────────────────

  // Activates a voice workflow on a number. Every entry point (editor and chat)
  // goes through here, so plan checks belong in this function. Activating again
  // updates the workflow's assistant instead of creating another one.
  async activate(ctx: WorkspaceCtx, input: ActivateVoiceInput) {
    const existing = await repo.getVoiceAgentByWorkflow(
      ctx.db,
      ctx.workspaceId,
      input.workflowId,
    );
    await assertCanUseVoiceAgent(ctx.db, ctx.workspaceId, existing);

    const phoneNum = await repo.getPhoneNumber(
      ctx.db,
      ctx.workspaceId,
      input.phoneNumberId,
    );
    if (!phoneNum) throw appError(ErrCode.NotFound, "Phone number not found");
    const alreadyAssigned =
      phoneNum.voiceAgentId !== null && phoneNum.voiceAgentId === existing?.id;
    if (phoneNum.voiceAgentId && !alreadyAssigned) {
      throw appError(
        ErrCode.Conflict,
        "Phone number is already assigned to a voice agent",
      );
    }

    const [workflow] = await ctx.db
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.id, input.workflowId))
      .limit(1);

    if (!workflow || workflow.workspaceId !== ctx.workspaceId) {
      throw appError(ErrCode.NotFound, "Workflow not found");
    }
    if (workflow.kind !== "voice-agent") {
      throw appError(ErrCode.BadInput, "Workflow is not a voice-agent");
    }
    if (!workflow.currentVersionId) {
      throw appError(ErrCode.BadInput, "Workflow has no current version");
    }

    const [version] = await ctx.db
      .select()
      .from(schema.workflowVersions)
      .where(eq(schema.workflowVersions.id, workflow.currentVersionId))
      .limit(1);

    if (!version) {
      throw appError(ErrCode.NotFound, "Workflow version not found");
    }

    await assertDocumentModelsAllowed(
      ctx.db,
      ctx.workspaceId,
      version.document,
    );

    const voiceAgent = await saveAssistant(
      ctx,
      input.workflowId,
      existing,
      compileVersion(workflow.name, version),
      async (agent) => {
        await bindAssistantToNumber(
          phoneNum.vapiPhoneNumberId,
          agent.externalAssistantId,
        );
        await repo.updatePhoneNumber(ctx.db, input.phoneNumberId, {
          voiceAgentId: agent.id,
        });
        if (!alreadyAssigned) {
          await ctx.db
            .insert(schema.usageEvents)
            .values({
              workspaceId: ctx.workspaceId,
              kind: "phone_number_month",
              quantity: 1,
              unit: "number",
              costCents: phoneNum.monthlyCostCents,
              credits: centsToCredits(phoneNum.monthlyCostCents),
              billable: true,
              idempotencyKey: `phone_activate:${agent.id}:${new Date().toISOString().slice(0, 7)}`,
            })
            .onConflictDoNothing();
        }
        await markWorkflowDeployed(
          ctx.db,
          input.workflowId,
          ctx.workspaceId,
          version.id,
        );
      },
    );

    return { voiceAgentId: voiceAgent.id };
  },

  // Applies a newly deployed version to the workflow's live assistant. Does
  // nothing for a workflow that isn't activated on a number.
  async syncDeployedVersion(
    ctx: WorkspaceCtx,
    workflow: { readonly id: string; readonly name: string },
    version: VersionToDeploy,
  ) {
    const existing = await repo.getVoiceAgentByWorkflow(
      ctx.db,
      ctx.workspaceId,
      workflow.id,
    );
    if (!existing?.enabled) return;
    await assertCanUseVoiceAgent(ctx.db, ctx.workspaceId, existing);
    await saveAssistant(
      ctx,
      workflow.id,
      existing,
      compileVersion(workflow.name, version),
      async () => {},
    );
  },

  async deactivate(ctx: WorkspaceCtx, input: DeactivateVoiceInput) {
    const agent = await repo.getVoiceAgentByWorkflow(
      ctx.db,
      ctx.workspaceId,
      input.workflowId,
    );
    if (!agent) throw appError(ErrCode.NotFound, "Voice agent not found");

    await deleteAssistant(agent.externalAssistantId);

    const nums = await ctx.db
      .select()
      .from(schema.phoneNumbers)
      .where(eq(schema.phoneNumbers.voiceAgentId, agent.id));

    for (const num of nums) {
      await repo.updatePhoneNumber(ctx.db, num.id, { voiceAgentId: null });
    }

    await repo.updateVoiceAgent(ctx.db, agent.id, { enabled: false });

    await ctx.db
      .update(schema.workflows)
      .set({ status: "paused" })
      .where(eq(schema.workflows.id, input.workflowId));

    return { workflowId: input.workflowId };
  },

  async list(ctx: WorkspaceCtx) {
    return repo.listVoiceAgents(ctx.db, ctx.workspaceId);
  },

  async get(ctx: WorkspaceCtx, input: GetVoiceAgentInput) {
    const [agent] = await ctx.db
      .select()
      .from(schema.voiceAgents)
      .where(eq(schema.voiceAgents.id, input.voiceAgentId))
      .limit(1);

    if (!agent || agent.workspaceId !== ctx.workspaceId) {
      throw appError(ErrCode.NotFound, "Voice agent not found");
    }

    const phones = await ctx.db
      .select()
      .from(schema.phoneNumbers)
      .where(eq(schema.phoneNumbers.voiceAgentId, agent.id));

    return { agent, phoneNumbers: phones };
  },

  async listCalls(ctx: WorkspaceCtx, input: ListVoiceCallsInput) {
    return repo.listVoiceCalls(
      ctx.db,
      ctx.workspaceId,
      input.voiceAgentId,
      input.limit,
    );
  },

  async listCallsByPhone(ctx: WorkspaceCtx, input: ListCallsByPhoneInput) {
    return repo.listVoiceCallsByPhone(
      ctx.db,
      ctx.workspaceId,
      input.phoneNumberId,
      input.limit,
    );
  },
};

export async function connectByoTwilio(
  ctx: WorkspaceCtx,
  input: { accountSid: string; authToken: string; phoneNumber: string },
) {
  const creds: TwilioCreds = {
    accountSid: input.accountSid,
    authToken: input.authToken,
  };
  const webhookBaseUrl = env.BACKEND_URL;

  const twilioResult = await fetchAndConfigureExistingNumber(
    creds,
    input.phoneNumber,
    webhookBaseUrl,
  );

  const vapiNumber = await importTwilioNumber(twilioResult.e164, creds);

  const [credRow] = await ctx.db
    .insert(schema.voiceTwilioCreds)
    .values({
      workspaceId: ctx.workspaceId,
      credentialEncrypted: JSON.stringify({
        accountSid: input.accountSid,
        authToken: input.authToken,
      }),
    })
    .returning();

  return repo.insertPhoneNumber(ctx.db, {
    workspaceId: ctx.workspaceId,
    e164: twilioResult.e164,
    twilioSid: twilioResult.twilioSid,
    vapiPhoneNumberId: vapiNumber.id,
    source: "byo",
    connectionId: null,
    byoTwilioCredId: credRow!.id,
    status: "active",
    capabilities: twilioResult.capabilities,
    monthlyCostCents: 0,
  });
}
