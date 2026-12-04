import { describe, expect, it, vi } from 'vitest';
import { applyHardwareZoom, lockSingleShotFocus, requestContinuousAutofocus, triggerRefocus } from './camera-focus';

describe('requestContinuousAutofocus', () => {
  it('requests continuous focus when the camera supports it', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = {
      getCapabilities: () => ({ focusMode: ['manual', 'continuous'] }),
      applyConstraints,
    };

    await expect(requestContinuousAutofocus(track)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ focusMode: 'continuous' }],
    });
  });

  it('leaves focus unchanged when the camera does not expose continuous focus', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = {
      getCapabilities: () => ({ focusMode: ['manual'] }),
      applyConstraints,
    };

    await expect(requestContinuousAutofocus(track)).resolves.toBe(false);
    expect(applyConstraints).not.toHaveBeenCalled();
  });

  it('triggers single-shot refocus and clamps hardware zoom when supported', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = {
      getCapabilities: () => ({
        focusMode: ['single-shot', 'continuous'],
        zoom: { min: 1, max: 3, step: 0.1 },
      }),
      applyConstraints,
    };

    await expect(lockSingleShotFocus(track)).resolves.toBe(true);
    await expect(triggerRefocus(track)).resolves.toBe(true);
    await expect(applyHardwareZoom(track, 5)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ zoom: 3 }],
    });
  });

  it('pins manual focusDistance when exposed to stop continuous AF hunting', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = {
      getCapabilities: () => ({
        focusMode: ['continuous', 'manual'],
        focusDistance: { min: 0.1, max: 10, step: 0.05 },
      }),
      getSettings: () => ({
        focusMode: 'continuous',
        focusDistance: 3.4,
      }),
      applyConstraints,
    };

    await expect(lockSingleShotFocus(track)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ focusMode: 'manual', focusDistance: 3.4 }],
    });

    await expect(triggerRefocus(track)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ focusMode: 'manual' }],
    });
    expect(applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ focusMode: 'continuous' }],
    });
  });
});
