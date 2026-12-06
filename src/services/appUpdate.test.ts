import {afterEach, describe, expect, it, vi} from 'vitest';
import {resetAppUpdateForTests, setAppBusy, whenIdleApplyUpdate} from './appUpdate';

describe('mise à jour sans coupure', () => {
  afterEach(() => resetAppUpdateForTests());

  it("s'installe tout de suite si rien n'est en cours", () => {
    const apply = vi.fn();
    whenIdleApplyUpdate(apply);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("attend la fin d'un enregistrement de cours", () => {
    const apply = vi.fn();
    setAppBusy('cours', true);
    whenIdleApplyUpdate(apply);
    expect(apply).not.toHaveBeenCalled();
    setAppBusy('studio', true);
    setAppBusy('cours', false);
    expect(apply).not.toHaveBeenCalled();
    setAppBusy('studio', false);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
