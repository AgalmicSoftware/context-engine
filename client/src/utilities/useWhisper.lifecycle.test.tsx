import type { Root } from 'react-dom/client';
import {
  deferred,
  presentFixture,
  actRuntime,
  mockGetUserMedia,
  type Deferred,
  type WhisperHook,
  type RecorderConstructor,
  type MonitorFactory,
} from './utilities.testUtils';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const microphone = () => {
  const track = { stop: jest.fn(), readyState: 'live' };
  return { active: true, getAudioTracks: () => [track], getTracks: () => [track], track };
};
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

class TestAudioContext {
  state = 'running';
  currentTime = 0;
  createMediaStreamSource = jest.fn(() => ({ connect: jest.fn() }));
  createGain = () => ({ gain: { setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() }, connect: jest.fn() });
  createMediaStreamDestination = () => ({ stream: {} });
  close = jest.fn(async () => {
    this.state = 'closed';
  });
  resume = jest.fn(async () => {
    this.state = 'running';
  });
}

// The hook builds its context from window.AudioContext, which these tests replace with TestAudioContext.
const testAudioContext = (value: unknown): TestAudioContext => {
  if (value instanceof TestAudioContext) return value;
  throw new Error('Expected the hook to hold a TestAudioContext');
};

describe('useWhisper startup ownership', () => {
  let root: Root | null;
  let container: HTMLDivElement;
  let hook: WhisperHook;
  let useHook: typeof import('./useWhisper').useWhisper;
  let loadRecorder: Deferred<RecorderConstructor> & { Recorder?: RecorderConstructor };
  let recorderStart: jest.Mock<void, []>;
  let recorderDestroy: jest.Mock<void, []>;
  let recorderResume: jest.Mock<void | Promise<void>, []>;
  let recorderStop: jest.Mock<unknown, [() => unknown]>;
  let onRecordingStop: jest.Mock<void, []>;
  let loadHark: Deferred<MonitorFactory>;
  let silenceDetection: boolean;
  let monitorFactory: MonitorFactory;
  let originalMediaDevices: MediaDevices;
  let originalAudioContext: typeof window.AudioContext;
  let originalActEnvironment: boolean | undefined;

  const Harness = () => {
    hook = useHook({ silenceDetection, onRecordingStop });
    return null;
  };

  beforeEach(() => {
    originalActEnvironment = actRuntime.IS_REACT_ACT_ENVIRONMENT;
    actRuntime.IS_REACT_ACT_ENVIRONMENT = true;
    originalMediaDevices = navigator.mediaDevices;
    originalAudioContext = window.AudioContext;
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: TestAudioContext });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: jest.fn() } });
    loadRecorder = deferred<RecorderConstructor>();
    recorderStart = jest.fn();
    recorderDestroy = jest.fn();
    recorderResume = jest.fn();
    recorderStop = jest.fn((callback) => callback());
    onRecordingStop = jest.fn();
    loadHark = deferred<MonitorFactory>();
    silenceDetection = false;
    monitorFactory = jest.fn(() => ({ on: jest.fn(), stop: jest.fn() }));
    class Recorder {
      startRecording = recorderStart;
      destroy = recorderDestroy;
      pauseRecording = jest.fn();
      resumeRecording = recorderResume;
      stopRecording = recorderStop;
      getBlob = () => new Blob([]);
    }
    jest.resetModules();
    jest.doMock('react', () => React);
    jest.doMock('recordrtc', () => ({ __esModule: true, default: loadRecorder.promise }));
    jest.doMock('hark', () => ({ __esModule: true, default: loadHark.promise }));
    jest.doMock('./ai/aiSettings.js', () => ({ getEffectiveTranscriptionConfig: jest.fn() }));
    jest.doMock('./worker/corsProxy.js', () => ({ getCorsProxyUrlOrThrow: jest.fn() }));
    jest.doMock('./worker/workerAuth.js', () => ({ fetchWorkerWithAuth: jest.fn() }));
    jest.doMock('./worker/workerSessionResolution.js', () => ({ defaultStrictAllowDemoFallback: jest.fn() }));
    useHook = jest.requireActual<typeof import('./useWhisper')>('./useWhisper').useWhisper;
    loadRecorder.Recorder = Recorder;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => presentFixture(root).render(<Harness />));
  });

  afterEach(() => {
    if (root) act(() => presentFixture(root).unmount());
    container.remove();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: originalAudioContext });
    actRuntime.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
    jest.restoreAllMocks();
  });

  it('stops permission granted after unmount without starting a recorder', async () => {
    const permission = deferred<ReturnType<typeof microphone>>();
    const stream = microphone();
    mockGetUserMedia().mockReturnValue(permission.promise);
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    act(() => {
      starting = hook.startRecording();
    });
    act(() => presentFixture(root).unmount());
    root = null;
    await act(async () => {
      permission.resolve(stream);
      await starting;
    });
    expect(stream.track.stop).toHaveBeenCalledTimes(1);
    expect(recorderStart).not.toHaveBeenCalled();
    expect(hook.mediaStreamRef.current).toBeNull();
  });

  it('allows only one start before React can commit the requesting state', async () => {
    const permission = deferred<ReturnType<typeof microphone>>();
    const stream = microphone();
    mockGetUserMedia().mockReturnValue(permission.promise);
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starts: ReturnType<WhisperHook['startRecording']>[] | undefined;
    act(() => {
      starts = [hook.startRecording(), hook.startRecording()];
    });
    expect(mockGetUserMedia()).toHaveBeenCalledTimes(1);
    await act(async () => {
      permission.resolve(stream);
      await Promise.all(presentFixture(starts));
    });
    expect(recorderStart).toHaveBeenCalledTimes(1);
  });

  it.each(['resolve', 'reject'])(
    'ignores an older permission %s after cancellation and a newer start',
    async (outcome) => {
      const permission = deferred<ReturnType<typeof microphone>>();
      const oldStream = microphone();
      const newStream = microphone();
      mockGetUserMedia().mockReturnValueOnce(permission.promise).mockResolvedValueOnce(newStream);
      loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
      let oldStart: ReturnType<WhisperHook['startRecording']> | undefined;
      act(() => {
        oldStart = hook.startRecording();
      });
      await act(async () => {
        await hook.stopRecording();
      });
      await act(async () => {
        await hook.startRecording();
      });
      await act(async () => {
        if (outcome === 'resolve') permission.resolve(oldStream);
        else permission.reject(Object.assign(new Error('old denial'), { name: 'NotAllowedError' }));
        await oldStart;
      });
      expect(recorderStart).toHaveBeenCalledTimes(1);
      expect(hook.mediaStreamRef.current).toBe(newStream);
      expect(hook.status).toBe('recording');
      expect(hook.errorMessage).toBe('');
      if (outcome === 'resolve') expect(oldStream.track.stop).toHaveBeenCalledTimes(1);
      expect(newStream.track.stop).not.toHaveBeenCalled();
    },
  );

  it('cancels a start while the recorder module is still loading', async () => {
    const stream = microphone();
    mockGetUserMedia().mockResolvedValue(stream);
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    await act(async () => {
      starting = hook.startRecording();
      await settle();
    });
    expect(hook.mediaStreamRef.current).toBe(stream);
    await act(async () => {
      await hook.stopRecording();
    });
    await act(async () => {
      loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
      await starting;
    });
    expect(stream.track.stop).toHaveBeenCalledTimes(1);
    expect(recorderStart).not.toHaveBeenCalled();
    expect(hook.status).toBe('idle');
  });

  it('keeps a newer audio context when an obsolete resume and close finish', async () => {
    const resume = deferred();
    const close = deferred();
    const oldContext = new TestAudioContext();
    oldContext.state = 'suspended';
    oldContext.resume.mockImplementation(() => resume.promise);
    oldContext.close.mockImplementation(() => close.promise);
    const contextRef: { current: unknown } = hook.audioContextRef;
    contextRef.current = oldContext;
    const oldStream = microphone();
    const newStream = microphone();
    mockGetUserMedia().mockResolvedValueOnce(oldStream).mockResolvedValueOnce(newStream);
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    await act(async () => {
      starting = hook.startRecording();
      await settle();
    });
    expect(oldContext.resume).toHaveBeenCalledTimes(1);
    await act(async () => {
      await hook.stopRecording();
    });
    await act(async () => {
      await hook.startRecording();
    });
    const newContext = hook.audioContextRef.current;
    await act(async () => {
      close.resolve();
      resume.resolve();
      await starting;
    });
    expect(newContext).not.toBe(oldContext);
    expect(hook.audioContextRef.current).toBe(newContext);
    expect(oldContext.createMediaStreamSource).not.toHaveBeenCalled();
    expect(recorderStart).toHaveBeenCalledTimes(1);
    expect(oldStream.track.stop).toHaveBeenCalledTimes(1);
    expect(newStream.track.stop).not.toHaveBeenCalled();
  });

  it('can start after StrictMode repeats effect setup and cleanup', async () => {
    act(() =>
      presentFixture(root).render(
        <React.StrictMode>
          <Harness />
        </React.StrictMode>,
      ),
    );
    const stream = microphone();
    mockGetUserMedia().mockResolvedValue(stream);
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    expect(recorderStart).toHaveBeenCalledTimes(1);
    expect(hook.status).toBe('recording');
  });

  it.each(['resolve', 'reject'])('ignores a silence detector import %s after cancellation', async (outcome) => {
    silenceDetection = true;
    act(() => presentFixture(root).render(<Harness />));
    const stream = microphone();
    mockGetUserMedia().mockResolvedValue(stream);
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    await act(async () => {
      starting = hook.startRecording();
      await settle();
    });
    expect(recorderStart).toHaveBeenCalledTimes(1);
    await act(async () => {
      await hook.stopRecording();
    });
    await act(async () => {
      if (outcome === 'resolve') loadHark.resolve(monitorFactory);
      else loadHark.reject(new Error('late module failure'));
      await starting;
    });
    expect(monitorFactory).not.toHaveBeenCalled();
    expect(hook.errorMessage).toBe('');
    expect(hook.status).toBe('idle');
  });

  it('ignores a recorder resume that finishes after unmount', async () => {
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    await act(async () => {
      await hook.pauseRecording();
    });
    const resuming = deferred();
    recorderResume.mockReturnValue(resuming.promise);
    const audioContext = testAudioContext(hook.audioContextRef.current);
    audioContext.state = 'suspended';
    let resume: ReturnType<WhisperHook['resumeRecording']> | undefined;
    act(() => {
      resume = hook.resumeRecording();
    });
    act(() => presentFixture(root).unmount());
    root = null;
    await act(async () => {
      resuming.resolve();
      await resume;
    });
    expect(audioContext.resume).not.toHaveBeenCalled();
    expect(monitorFactory).not.toHaveBeenCalled();
  });

  it('ignores a silence detector failure after a completed recording', async () => {
    silenceDetection = true;
    act(() => presentFixture(root).render(<Harness />));
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    await act(async () => {
      starting = hook.startRecording();
      await settle();
    });
    now.mockReturnValue(2000);
    testAudioContext(hook.audioContextRef.current).state = 'closed';
    await act(async () => {
      await hook.stopRecording();
    });
    await act(async () => {
      loadHark.reject(new Error('late detector failure'));
      await starting;
    });
    expect(hook.status).toBe('ready');
    expect(hook.errorMessage).toBe('');
  });

  it('does not resume the context of a newer recording when an old recorder resume finishes', async () => {
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    await act(async () => {
      await hook.pauseRecording();
    });
    const resuming = deferred();
    recorderResume.mockReturnValue(resuming.promise);
    let resume: ReturnType<WhisperHook['resumeRecording']> | undefined;
    act(() => {
      resume = hook.resumeRecording();
    });
    testAudioContext(hook.audioContextRef.current).state = 'closed';
    await act(async () => {
      await hook.stopRecording();
    });
    await act(async () => {
      await hook.startRecording();
    });
    const newContext = testAudioContext(hook.audioContextRef.current);
    newContext.state = 'suspended';
    await act(async () => {
      resuming.resolve();
      await resume;
    });
    expect(newContext.resume).not.toHaveBeenCalled();
  });

  it('ignores a recorder stop callback after unmount', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    now.mockReturnValue(2000);
    testAudioContext(hook.audioContextRef.current).state = 'closed';
    let stopped: (() => unknown) | undefined;
    recorderStop.mockImplementation((callback) => {
      stopped = callback;
    });
    let stopping: ReturnType<WhisperHook['stopRecording']> | undefined;
    act(() => {
      stopping = hook.stopRecording();
    });
    act(() => presentFixture(root).unmount());
    root = null;
    await act(async () => {
      await expect(presentFixture(stopped)()).resolves.toBeUndefined();
      await stopping;
    });
    expect(onRecordingStop).not.toHaveBeenCalled();
  });

  it('ignores audio context closure after unmount during stop', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    now.mockReturnValue(2000);
    const closing = deferred();
    testAudioContext(hook.audioContextRef.current).state = 'suspended';
    testAudioContext(hook.audioContextRef.current).close.mockReturnValue(closing.promise);
    let stopping: ReturnType<WhisperHook['stopRecording']> | undefined;
    act(() => {
      stopping = hook.stopRecording();
    });
    act(() => presentFixture(root).unmount());
    root = null;
    await act(async () => {
      closing.resolve();
      await stopping;
    });
    expect(onRecordingStop).not.toHaveBeenCalled();
  });

  it('retains one silence monitor when startup and resume share a delayed import', async () => {
    silenceDetection = true;
    act(() => presentFixture(root).render(<Harness />));
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    let starting: ReturnType<WhisperHook['startRecording']> | undefined;
    await act(async () => {
      starting = hook.startRecording();
      await settle();
    });
    await act(async () => {
      await hook.pauseRecording();
    });
    let resuming: ReturnType<WhisperHook['resumeRecording']> | undefined;
    await act(async () => {
      resuming = hook.resumeRecording();
      await settle();
    });
    await act(async () => {
      loadHark.resolve(monitorFactory);
      await Promise.all([starting, resuming]);
    });
    expect(
      monitorFactory.mock.results.filter((result) => {
        if (result.type !== 'return') throw new Error('Expected a returned monitor');
        return !result.value.stop.mock.calls.length;
      }),
    ).toHaveLength(1);
  });

  it('ignores a resume rejection after stop enters processing in the same attempt', async () => {
    mockGetUserMedia().mockResolvedValue(microphone());
    loadRecorder.resolve(presentFixture(loadRecorder.Recorder));
    await act(async () => {
      await hook.startRecording();
    });
    await act(async () => {
      await hook.pauseRecording();
    });
    const resuming = deferred();
    recorderResume.mockReturnValue(resuming.promise);
    let resume: ReturnType<WhisperHook['resumeRecording']> | undefined;
    act(() => {
      resume = hook.resumeRecording();
    });
    const closing = deferred();
    testAudioContext(hook.audioContextRef.current).state = 'suspended';
    testAudioContext(hook.audioContextRef.current).close.mockReturnValue(closing.promise);
    let stopping: ReturnType<WhisperHook['stopRecording']> | undefined;
    act(() => {
      stopping = hook.stopRecording();
    });
    await act(async () => {
      resuming.reject(new Error('obsolete resume'));
      await resume;
    });
    expect(hook.status).toBe('processing');
    expect(hook.errorMessage).toBe('');
    await act(async () => {
      closing.resolve();
      await stopping;
    });
  });
});
