import { createMiddleware, createStart } from '@tanstack/react-start';

const STREAM_LIFETIME_ERROR = 'Stream lifetime exceeded';
const streamLifetimeGuardKey = '__ACE_STREAM_LIFETIME_GUARD__';
const workflowShutdownTimingKey = '__ACE_WORKFLOW_SHUTDOWN_TIMING__';
let workflowRecoveryReady: Promise<void> = Promise.resolve();

if (typeof process !== 'undefined' && typeof process.on === 'function' && !(globalThis as any)[streamLifetimeGuardKey]) {
  (globalThis as any)[streamLifetimeGuardKey] = true;
  process.on('uncaughtException', (error) => {
    if (String((error as Error)?.message || error).includes(STREAM_LIFETIME_ERROR)) {
      console.warn('[ACEHarness] TanStack SSR stream timed out and was cleaned up.');
      return;
    }
    throw error;
  });
}

if (import.meta.env.SSR) {
  const processWithWorkflowShutdown = process as NodeJS.Process & {
    [workflowShutdownTimingKey]?: boolean;
  };
  if (!processWithWorkflowShutdown[workflowShutdownTimingKey]) {
    processWithWorkflowShutdown[workflowShutdownTimingKey] = true;
    let isShuttingDown = false;
    const recordWorkflowShutdown = async () => {
      if (isShuttingDown) return;
      isShuttingDown = true;

      try {
        const { markActiveRunsWaitingForServiceShutdown } = await import('@/lib/run/state-persistence');
        await markActiveRunsWaitingForServiceShutdown();
      } catch (error) {
        console.warn('[ACEHarness] Failed to persist workflow shutdown timing:', error);
      }

      process.exit(0);
    };

    process.once('SIGTERM', () => { void recordWorkflowShutdown(); });
    process.once('SIGINT', () => { void recordWorkflowShutdown(); });
  }

  workflowRecoveryReady = import('@/lib/state-machine/workflow-manager')
    .then(async ({ StateMachineWorkflowManager }) => {
      await new StateMachineWorkflowManager().recoverFromCrash();
    })
    .catch((error) => {
      console.error('[ACEHarness] Workflow recovery failed:', error);
    });

  void import('@/lib/run/runtime-skills')
    .then(({ refreshBundledAceHarnessSkillsOnStartup }) => {
      refreshBundledAceHarnessSkillsOnStartup();
    })
    .catch((error) => {
      console.warn('[ACEHarness] Runtime skill startup refresh failed:', error);
    });
}

const requestContextMiddleware = createMiddleware().server(async ({ next }) => {
  if (import.meta.env.SSR) {
    await workflowRecoveryReady;
  }
  return next();
});

export const startInstance = createStart(() => ({
  requestMiddleware: [requestContextMiddleware],
}));
