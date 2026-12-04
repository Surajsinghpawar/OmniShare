interface AutofocusTrack {
  getCapabilities?: () => MediaTrackCapabilities & {
    focusMode?: readonly string[];
    focusDistance?: { min?: number; max?: number; step?: number };
    zoom?: { min?: number; max?: number; step?: number };
  };
  getSettings?: () => MediaTrackSettings & {
    focusMode?: string;
    focusDistance?: number;
  };
  applyConstraints: (constraints: MediaTrackConstraints) => Promise<void>;
}

type FocusConstraintSet = MediaTrackConstraintSet & {
  focusMode?: ConstrainDOMString;
  focusDistance?: number;
  zoom?: number;
};

export async function requestContinuousAutofocus(track: AutofocusTrack): Promise<boolean> {
  const capabilities = track.getCapabilities?.();
  if (!capabilities?.focusMode?.includes('continuous')) {
    return false;
  }

  const advanced: FocusConstraintSet[] = [{ focusMode: 'continuous' }];
  await track.applyConstraints({ advanced });
  return true;
}

export async function lockSingleShotFocus(track: AutofocusTrack): Promise<boolean> {
  const capabilities = track.getCapabilities?.();
  const modes = capabilities?.focusMode;
  if (!modes?.length) {
    return false;
  }
  if (modes.includes('single-shot')) {
    await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as FocusConstraintSet] });
    return true;
  }
  const settings = track.getSettings?.();
  if (modes.includes('manual') && typeof settings?.focusDistance === 'number' &&
      Number.isFinite(settings.focusDistance) && settings.focusDistance > 0) {
    const range = capabilities?.focusDistance;
    const min = typeof range?.min === 'number' ? range.min : settings.focusDistance;
    const max = typeof range?.max === 'number' ? range.max : settings.focusDistance;
    const focusDistance = Math.min(max, Math.max(min, settings.focusDistance));
    await track.applyConstraints({ advanced: [{ focusMode: 'manual', focusDistance } as FocusConstraintSet] });
    return true;
  }
  return false;
}

export async function triggerRefocus(track: AutofocusTrack): Promise<boolean> {
  const modes = track.getCapabilities?.()?.focusMode;
  if (!modes?.length) {
    return false;
  }
  const currentMode = track.getSettings?.()?.focusMode;
  if (modes.includes('single-shot')) {
    await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as FocusConstraintSet] });
    if (modes.includes('continuous')) {
      await waitMs(80);
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as FocusConstraintSet] });
    }
    return true;
  }
  if (modes.includes('continuous')) {
    if (currentMode === 'continuous' && modes.includes('manual')) {
      await track.applyConstraints({ advanced: [{ focusMode: 'manual' } as FocusConstraintSet] });
      await waitMs(60);
    }
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as FocusConstraintSet] });
    return true;
  }
  return false;
}

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function applyHardwareZoom(track: AutofocusTrack, zoomFactor: number): Promise<boolean> {
  const zoomCap = track.getCapabilities?.()?.zoom;
  if (!zoomCap || typeof zoomCap.max !== 'number') {
    return false;
  }
  const min = typeof zoomCap.min === 'number' ? zoomCap.min : 1;
  const clamped = Math.min(zoomCap.max, Math.max(min, zoomFactor));
  await track.applyConstraints({ advanced: [{ zoom: clamped } as FocusConstraintSet] });
  return true;
}
