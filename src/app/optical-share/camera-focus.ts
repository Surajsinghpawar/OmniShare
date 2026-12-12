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

/** Result of focus lock attempt */
export interface FocusLockResult {
  readonly success: boolean;
  readonly strategy: 'single-shot' | 'manual-distance' | 'continuous-fallback' | 'none';
  readonly message: string;
}

export async function requestContinuousAutofocus(track: AutofocusTrack): Promise<boolean> {
  const capabilities = track.getCapabilities?.();
  if (!capabilities?.focusMode?.includes('continuous')) {
    return false;
  }

  const advanced: FocusConstraintSet[] = [{ focusMode: 'continuous' }];
  await track.applyConstraints({ advanced });
  return true;
}

export async function lockSingleShotFocus(track: AutofocusTrack): Promise<FocusLockResult> {
  const capabilities = track.getCapabilities?.();
  const modes = capabilities?.focusMode;
  const settings = track.getSettings?.();

  // Strategy 1: Native single-shot focus mode (best - camera handles it)
  if (modes?.includes('single-shot')) {
    try {
      await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as FocusConstraintSet] });
      return { success: true, strategy: 'single-shot', message: 'Focus locked via single-shot autofocus' };
    } catch (e) {
      // Fall through to next strategy
    }
  }

  // Strategy 2: Manual focus distance at optimal 30cm (if supported)
  if (modes?.includes('manual') && typeof settings?.focusDistance === 'number' &&
      Number.isFinite(settings.focusDistance) && settings.focusDistance > 0) {
    try {
      const range = capabilities?.focusDistance;
      const min = typeof range?.min === 'number' ? range.min : 0.1;
      const max = typeof range?.max === 'number' ? range.max : 1.0;
      const optimalDistance = 0.30; // 30cm optimal for optical transfer
      const focusDistance = Math.min(max, Math.max(min, optimalDistance));
      await track.applyConstraints({ advanced: [{ focusMode: 'manual', focusDistance } as FocusConstraintSet] });
      return { success: true, strategy: 'manual-distance', message: `Focus locked at ${Math.round(focusDistance * 100)}cm (manual)` };
    } catch (e) {
      // Fall through to next strategy
    }
  }

  // Strategy 3: Trigger single-shot then resume continuous (fallback)
  if (modes?.includes('single-shot') && modes?.includes('continuous')) {
    try {
      await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as FocusConstraintSet] });
      await waitMs(100);
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as FocusConstraintSet] });
      return { success: true, strategy: 'continuous-fallback', message: 'Focus refreshed via single-shot trigger' };
    } catch (e) {
      // Fall through
    }
  }

  return { success: false, strategy: 'none', message: 'Focus lock not supported on this camera' };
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
