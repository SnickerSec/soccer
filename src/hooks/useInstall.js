import { useSyncExternalStore } from 'react';
import { getInstallState, shouldNudgeInstall, subscribeInstall } from '@/modules/install';

export function useInstall() {
  return {
    state: useSyncExternalStore(subscribeInstall, getInstallState),
    nudge: useSyncExternalStore(subscribeInstall, shouldNudgeInstall),
  };
}
