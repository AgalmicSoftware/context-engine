import type { Root } from 'react-dom/client';
import {
  formDataFixture,
  fileFixture,
  presentFixture,
  actRuntime,
  type WhisperHook,
  type WhisperOptions,
} from './utilities.testUtils';
import { fetchRuntime, type FetchFixture } from './worker/worker.testUtils';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

jest.mock('recordrtc', () => {
  let nextBlob: Blob | null = null;

  class MockRecordRTC {
    options: Record<string, unknown>;
    state: string;
    _blob: Blob;
    static __setBlob: (blob: Blob) => void;
    static StereoAudioRecorder: () => void;
    constructor(_stream: unknown, options: Record<string, unknown> = {}) {
      this.options = options;
      this.state = 'recording';
      this._blob = nextBlob || new Blob([new Uint8Array(256)], { type: 'audio/wav' });
    }

    startRecording() {
      this.state = 'recording';
    }

    stopRecording(cb: unknown) {
      this.state = 'stopped';
      if (typeof cb === 'function') cb();
    }

    pauseRecording() {
      this.state = 'paused';
    }

    resumeRecording() {
      this.state = 'recording';
    }

    getBlob() {
      return this._blob;
    }

    destroy() {
      this.state = 'destroyed';
    }
  }

  MockRecordRTC.__setBlob = (blob: Blob) => {
    nextBlob = blob;
  };
  MockRecordRTC.StereoAudioRecorder = function StereoAudioRecorder() {};
  return MockRecordRTC;
});

jest.mock('hark', () =>
  jest.fn(() => ({
    on: jest.fn(),
    stop: jest.fn(),
  })),
);

jest.mock('./ai/aiSettings.js', () => ({
  getEffectiveTranscriptionConfig: jest.fn(),
}));

jest.mock('./worker/corsProxy.js', () => ({
  getCorsProxyUrlOrThrow: jest.fn(),
}));

jest.mock('./worker/workerAuth.js', () => ({
  fetchWorkerWithAuth: jest.fn(),
}));

jest.mock('./useWhisper.js', () => jest.requireActual('./useWhisper.js'));

import RecordRTC from 'recordrtc';
import { TRANSCRIBE_MAX_UPLOAD_BYTES } from './ai/aiClientAudioTranscription.js';
import { getEffectiveTranscriptionConfig } from './ai/aiSettings.js';
import { getCorsProxyUrlOrThrow } from './worker/corsProxy.js';
import { fetchWorkerWithAuth } from './worker/workerAuth.js';
import { useWhisper, RECORDING_STATUS } from './useWhisper';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from './session/sessionModeProfile';

const mockWorkerFetch =
  jest.mocked<(...args: Parameters<typeof fetchWorkerWithAuth>) => Promise<Partial<Response>>>(fetchWorkerWithAuth);
const mockTranscriptionConfig = jest.mocked<
  (
    ...args: Parameters<typeof getEffectiveTranscriptionConfig>
  ) => Promise<Partial<Awaited<ReturnType<typeof getEffectiveTranscriptionConfig>>>>
>(getEffectiveTranscriptionConfig);
const mockRecorder = RecordRTC as typeof RecordRTC & { __setBlob: (blob: Blob) => void };
const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

const WhisperHarness = React.forwardRef<WhisperHook, { options?: WhisperOptions }>(({ options }, ref) => {
  const hook = useWhisper(options);
  React.useImperativeHandle(ref, () => hook, [hook]);
  return null;
});

class MockAudioContext {
  state: string;
  currentTime: number;
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
  }
  createMediaStreamSource() {
    return { connect: jest.fn(), disconnect: jest.fn() };
  }
  createGain() {
    return {
      gain: {
        value: 1,
        setValueAtTime: jest.fn(),
        linearRampToValueAtTime: jest.fn(),
        cancelScheduledValues: jest.fn(),
      },
      connect: jest.fn(),
    };
  }
  createMediaStreamDestination() {
    return { stream: { id: 'dest' } };
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

// The hook builds its context from window.AudioContext, which these tests replace with MockAudioContext.
const mockAudioContext = (value: unknown): MockAudioContext => {
  if (value instanceof MockAudioContext) return value;
  throw new Error('Expected the hook to hold a MockAudioContext');
};

describe('useWhisper', () => {
  let container: HTMLDivElement | null;
  let root: Root | null;
  let previousActEnvironment: boolean | undefined;
  let ref: React.RefObject<WhisperHook> | null;
  let nowSpy: jest.SpyInstance<number, []>;
  let setNow: (next: number) => void;
  let originalAudioContext: typeof window.AudioContext;
  let originalWebkitAudioContext: unknown;
  let originalMediaDevices: MediaDevices;
  let originalFetch: FetchFixture;

  const currentHook = () => presentFixture(ref?.current);
  const fakeTrack = { stop: jest.fn(), readyState: 'live' };
  const fakeStream = {
    active: true,
    getAudioTracks: () => [fakeTrack],
    getTracks: () => [fakeTrack],
  };

  beforeAll(() => {
    previousActEnvironment = actRuntime.IS_REACT_ACT_ENVIRONMENT;
    actRuntime.IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    ref = React.createRef<WhisperHook>();

    originalAudioContext = window.AudioContext;
    originalWebkitAudioContext = window.webkitAudioContext;
    originalMediaDevices = navigator.mediaDevices;
    originalFetch = fetchRuntime.fetch;

    Object.defineProperty(window, 'AudioContext', {
      value: MockAudioContext,
      configurable: true,
    });
    Object.defineProperty(window, 'webkitAudioContext', {
      value: MockAudioContext,
      configurable: true,
    });

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: jest.fn().mockResolvedValue(fakeStream) },
      configurable: true,
    });

    fetchRuntime.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'hello world' }),
    });

    jest.mocked(getCorsProxyUrlOrThrow).mockResolvedValue('https://fake.worker');
    mockWorkerFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'hello world' }),
    });

    mockTranscriptionConfig.mockResolvedValue({
      provider: 'openai',
      model: 'whisper-1',
      apiKey: '',
    });

    mockRecorder.__setBlob(new Blob([new Uint8Array(256)], { type: 'audio/wav' }));

    let now = 1000;
    nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    setNow = (next) => {
      now = next;
    };
  });

  afterEach(() => {
    if (root) {
      act(() => {
        presentFixture(root).unmount();
      });
      root = null;
    }
    presentFixture(container).remove();
    container = null;
    ref = null;
    Object.defineProperty(window, 'AudioContext', {
      value: originalAudioContext,
      configurable: true,
    });
    Object.defineProperty(window, 'webkitAudioContext', {
      value: originalWebkitAudioContext,
      configurable: true,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
    fetchRuntime.fetch = originalFetch;
    jest.clearAllMocks();
    nowSpy.mockRestore();
  });

  afterAll(() => {
    if (typeof previousActEnvironment === 'undefined') {
      delete actRuntime.IS_REACT_ACT_ENVIRONMENT;
      return;
    }
    actRuntime.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });

  it('records and transcribes a session with authenticated fallback available', async () => {
    const onComplete = jest.fn();
    const onStop = jest.fn();
    const sessionConfig = {
      sessionSlug: 'demo-sh',
      sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
    };

    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            sessionSlug: 'demo-sh',
            sessionConfig,
            onTranscriptionComplete: onComplete,
            onRecordingStop: onStop,
          }}
        />,
      );
    });

    await act(async () => {
      await currentHook().startRecording();
    });

    const contextRef: { current: unknown } = currentHook().audioContextRef;
    if (!contextRef.current) {
      contextRef.current = new MockAudioContext();
    }
    mockAudioContext(contextRef.current).state = 'closed';
    setNow(2000);

    await act(async () => {
      await currentHook().stopRecording();
    });

    await act(async () => {
      await flushPromises();
      await flushPromises();
      await flushPromises();
      await flushPromises();
    });

    expect(onStop).toHaveBeenCalledWith(expect.any(Blob), 'audio/wav');
    expect(onComplete).toHaveBeenCalledWith('hello world');
    expect(currentHook().status).toBe(RECORDING_STATUS.READY);
    expect(currentHook().getLastRecordingBlob().blob).toBeInstanceOf(Blob);
    expect(fetchWorkerWithAuth).toHaveBeenCalledWith(
      expect.stringContaining('/transcribe'),
      expect.any(Object),
      expect.objectContaining({
        preferAnonymous: true,
        // The shared pipeline names the config's session, as its slug.
        sessionConfig: { ...sessionConfig, slug: 'demo-sh' },
        sessionSlug: 'demo-sh',
      }),
    );
    expect(mockWorkerFetch.mock.calls[0]?.[2]?.anonymousOnly).not.toBe(true);
    // An answer's dictation may still ask to sign in for the session's AI key.
    expect(mockWorkerFetch.mock.calls[0]?.[2]?.prompt).not.toBe(false);
    const requestInit = mockWorkerFetch.mock.calls[0]?.[1] || {};
    const uploadedFile = fileFixture(formDataFixture(requestInit.body).get('file'));
    expect(uploadedFile?.type).toBe('audio/wav');
    expect(String(uploadedFile?.name || '')).toMatch(/\.wav$/);
  });

  it('never asks for a signature or passkey when told not to', async () => {
    const onComplete = jest.fn();
    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            sessionSlug: 'demo-sh',
            sessionConfig: { sessionSlug: 'demo-sh', sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2' },
            signInPrompt: false,
            onTranscriptionComplete: onComplete,
          }}
        />,
      );
    });
    await act(async () => {
      await currentHook().startRecording();
    });
    const contextRef: { current: unknown } = currentHook().audioContextRef;
    if (!contextRef.current) contextRef.current = new MockAudioContext();
    mockAudioContext(contextRef.current).state = 'closed';
    setNow(2000);
    await act(async () => {
      await currentHook().stopRecording();
    });
    await act(async () => {
      await flushPromises();
      await flushPromises();
      await flushPromises();
      await flushPromises();
    });
    expect(onComplete).toHaveBeenCalledWith('hello world');
    expect(fetchWorkerWithAuth).toHaveBeenCalledWith(
      expect.stringContaining('/transcribe'),
      expect.any(Object),
      expect.objectContaining({ preferAnonymous: true, prompt: false }),
    );
    // Nor reads the person's own key, which may take a signature: the session's allowance pays.
    expect(getEffectiveTranscriptionConfig).toHaveBeenCalledWith(expect.objectContaining({ preferLocal: false }));
  });

  it.each([
    { label: 'Worker default', suppliedWorker: true, expectedModel: 'worker-transcription-model' },
    {
      label: 'explicit model',
      suppliedWorker: true,
      explicitModel: 'explicit-transcription-model',
      expectedModel: 'explicit-transcription-model',
    },
    { label: 'local override', suppliedWorker: true, localOverride: true, expectedModel: 'local-transcription-model' },
    {
      label: 'explicit model over local override',
      suppliedWorker: true,
      localOverride: true,
      explicitModel: 'explicit-transcription-model',
      expectedModel: 'explicit-transcription-model',
    },
    { label: 'unconfigured default', suppliedWorker: false, expectedModel: 'whisper-1' },
  ])(
    'uploads dictation with the resolved $label',
    async ({ suppliedWorker, localOverride, explicitModel, expectedModel }) => {
      const actualSettings = jest.requireActual<typeof import('./ai/aiSettings')>('./ai/aiSettings.js');
      const sessionConfig = suppliedWorker
        ? {
            slug: 'dictation-session',
            sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
            ai: { models: { transcription: { provider: 'openai', model: 'worker-transcription-model' } } },
          }
        : undefined;
      localStorage.clear();
      mockTranscriptionConfig.mockImplementation(actualSettings.getEffectiveTranscriptionConfig);
      try {
        if (localOverride) {
          actualSettings.saveLocalAiSettings({
            useLocal: true,
            transcription: { provider: 'openai', model: 'local-transcription-model' },
            providers: { openai: { apiKey: 'synthetic-transcription-key' } },
          });
        }
        act(() => {
          presentFixture(root).render(
            <WhisperHarness
              ref={ref}
              options={{
                silenceDetection: false,
                timeSlice: 0,
                sessionSlug: 'dictation-session',
                sessionConfig,
                workerUrl: 'https://dictation-worker.example.test',
                ...(explicitModel ? { model: explicitModel } : {}),
              }}
            />,
          );
        });
        await act(async () => {
          await currentHook().startRecording();
        });
        mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
        setNow(2000);
        await act(async () => {
          await currentHook().stopRecording();
          await flushPromises();
          await flushPromises();
        });
        expect(fetchWorkerWithAuth).toHaveBeenCalledTimes(1);
        const [url, request, auth] = mockWorkerFetch.mock.calls[0];
        expect(url).toBe('https://dictation-worker.example.test/transcribe');
        expect(formDataFixture(presentFixture(request).body).get('model')).toBe(expectedModel);
        expect(formDataFixture(presentFixture(request).body).get('provider')).toBe('openai');
        expect(formDataFixture(presentFixture(request).body).get('apiKey')).toBe(
          localOverride ? 'synthetic-transcription-key' : null,
        );
        expect(auth).toMatchObject({
          sessionSlug: 'dictation-session',
          sessionConfig: sessionConfig ?? null,
          preferAnonymous: true,
        });
        expect(presentFixture(auth).anonymousOnly).not.toBe(true);
        expect(currentHook().transcript.final).toBe('hello world');
      } finally {
        actualSettings.saveLocalAiSettings({ useLocal: false, providers: { openai: { apiKey: '' } } });
        localStorage.clear();
      }
    },
  );

  it('switches from a Continuity microphone to an available built-in computer microphone', async () => {
    const iphoneTrack = { label: 'iPhone Microphone', stop: jest.fn(), readyState: 'live' };
    const macTrack = { label: 'MacBook Pro Microphone', stop: jest.fn(), readyState: 'live' };
    const iphoneStream = {
      active: true,
      getAudioTracks: () => [iphoneTrack],
      getTracks: () => [iphoneTrack],
    };
    const macStream = {
      active: true,
      getAudioTracks: () => [macTrack],
      getTracks: () => [macTrack],
    };
    const getUserMedia = jest.fn().mockResolvedValueOnce(iphoneStream).mockResolvedValueOnce(macStream);
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia,
        enumerateDevices: jest.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'continuity-1', label: 'iPhone Microphone' },
          { kind: 'audioinput', deviceId: 'builtin-1', label: 'MacBook Pro Microphone' },
        ]),
      },
      configurable: true,
    });

    act(() => {
      presentFixture(root).render(<WhisperHarness ref={ref} options={{ silenceDetection: false }} />);
    });

    await act(async () => {
      await currentHook().startRecording();
    });

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0]).toEqual({
      audio: expect.objectContaining({
        autoGainControl: true,
        echoCancellation: true,
        noiseSuppression: true,
      }),
    });
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: expect.objectContaining({ deviceId: { exact: 'builtin-1' } }),
    });
    expect(iphoneTrack.stop).toHaveBeenCalledTimes(1);
  });

  it('preserves repeated short phrases in final transcripts', async () => {
    mockWorkerFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ text: 'yes yes yes' }),
    });
    const onComplete = jest.fn();

    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            onTranscriptionComplete: onComplete,
          }}
        />,
      );
    });

    await act(async () => {
      await currentHook().startRecording();
    });

    const contextRef: { current: unknown } = currentHook().audioContextRef;
    if (!contextRef.current) {
      contextRef.current = new MockAudioContext();
    }
    mockAudioContext(contextRef.current).state = 'closed';
    setNow(2000);

    await act(async () => {
      await currentHook().stopRecording();
    });

    await act(async () => {
      await flushPromises();
      await flushPromises();
      await flushPromises();
      await flushPromises();
    });

    expect(onComplete).toHaveBeenCalledWith('yes yes yes');
  });

  it('reports an unreadable transcription reply instead of an empty transcript', async () => {
    mockWorkerFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    });
    const onComplete = jest.fn();
    const onError = jest.fn();

    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            onTranscriptionComplete: onComplete,
            onError,
          }}
        />,
      );
    });

    await act(async () => {
      await currentHook().startRecording();
    });

    const contextRef: { current: unknown } = currentHook().audioContextRef;
    if (!contextRef.current) {
      contextRef.current = new MockAudioContext();
    }
    mockAudioContext(contextRef.current).state = 'closed';
    setNow(2000);

    await act(async () => {
      await currentHook().stopRecording();
    });

    await act(async () => {
      await flushPromises();
      await flushPromises();
      await flushPromises();
      await flushPromises();
    });

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('could not be read') }),
    );
    expect(onComplete).not.toHaveBeenCalled();
    expect(currentHook().errorMessage).toBe('Couldn’t transcribe the recording. Try again.');
  });

  it('hands the final transcript to the parent once, outside render', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const onComplete = jest.fn();
    let parentText = '';
    // AudioInput stores the transcript in its parent; StrictMode replays impure state updaters.
    const Parent = () => {
      const [text, setText] = React.useState('');
      parentText = text;
      const options = React.useMemo(
        () => ({
          silenceDetection: false,
          onTranscriptionComplete: (finalText: string) => {
            onComplete(finalText);
            setText(finalText);
          },
        }),
        [],
      );
      return <WhisperHarness ref={ref} options={options} />;
    };

    try {
      act(() => {
        presentFixture(root).render(
          <React.StrictMode>
            <Parent />
          </React.StrictMode>,
        );
      });

      await act(async () => {
        await currentHook().startRecording();
      });

      const contextRef: { current: unknown } = currentHook().audioContextRef;
      if (!contextRef.current) {
        contextRef.current = new MockAudioContext();
      }
      mockAudioContext(contextRef.current).state = 'closed';
      setNow(2000);

      await act(async () => {
        await currentHook().stopRecording();
      });

      await act(async () => {
        await flushPromises();
        await flushPromises();
        await flushPromises();
        await flushPromises();
      });

      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(onComplete).toHaveBeenCalledWith('hello world');
      expect(parentText).toBe('hello world');
      expect(currentHook().transcript.final).toBe('hello world');
      const errors = consoleError.mock.calls.map((args) => args.map(String).join(' ')).join('\n');
      expect(errors).not.toMatch(/Cannot update a component/);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('skips very short recordings', async () => {
    const onComplete = jest.fn();
    const onStop = jest.fn();

    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            onTranscriptionComplete: onComplete,
            onRecordingStop: onStop,
          }}
        />,
      );
    });

    await act(async () => {
      await currentHook().startRecording();
    });

    await act(async () => {
      await currentHook().stopRecording();
    });

    expect(onStop).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(fetchWorkerWithAuth).not.toHaveBeenCalled();
    expect(currentHook().status).toBe(RECORDING_STATUS.IDLE);
  });

  it('cancels an active recording without finalizing or uploading it', async () => {
    const onStop = jest.fn();
    const onComplete = jest.fn();
    act(() =>
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{ silenceDetection: false, onRecordingStop: onStop, onTranscriptionComplete: onComplete }}
        />,
      ),
    );
    await act(async () => {
      await currentHook().startRecording();
    });
    setNow(2000);
    act(() => {
      currentHook().cancelRecording();
    });
    await act(async () => {
      await flushPromises();
    });
    expect(currentHook().status).toBe(RECORDING_STATUS.IDLE);
    expect(currentHook().mediaStreamRef.current).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(fetchWorkerWithAuth).not.toHaveBeenCalled();
  });

  it('does not upload after cancellation while transcription settings are resolving', async () => {
    let resolveSettings:
      ((value: Partial<Awaited<ReturnType<typeof getEffectiveTranscriptionConfig>>>) => void) | undefined;
    mockTranscriptionConfig.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSettings = resolve;
      }),
    );
    const onComplete = jest.fn();
    act(() =>
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            workerUrl: 'https://original.worker.test',
            onTranscriptionComplete: onComplete,
          }}
        />,
      ),
    );
    await act(async () => {
      await currentHook().startRecording();
    });
    mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
    setNow(2000);
    await act(async () => {
      await currentHook().stopRecording();
    });
    act(() => {
      currentHook().cancelRecording();
    });
    act(() =>
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{
            silenceDetection: false,
            workerUrl: 'https://replacement.worker.test',
            onTranscriptionComplete: onComplete,
          }}
        />,
      ),
    );
    await act(async () => {
      await currentHook().startRecording();
    });
    await act(async () => {
      presentFixture(resolveSettings)({ provider: 'openai', model: 'whisper-1' });
      await flushPromises();
    });
    expect(fetchWorkerWithAuth).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(currentHook().status).toBe(RECORDING_STATUS.RECORDING);
    mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
    setNow(3000);
    await act(async () => {
      await currentHook().stopRecording();
      await flushPromises();
    });
    expect(fetchWorkerWithAuth).toHaveBeenCalledTimes(1);
    expect(mockWorkerFetch.mock.calls[0][0]).toBe('https://replacement.worker.test/transcribe');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('sends a recording too large for one request in parts the provider accepts', async () => {
    // About five minutes of the recorder's WAV; the browser decodes it for cutting.
    mockRecorder.__setBlob(new Blob([new Uint8Array(TRANSCRIBE_MAX_UPLOAD_BYTES + 1)], { type: 'audio/wav' }));
    const frames = 16000;
    class DecodingAudioContext extends MockAudioContext {
      decodeAudioData() {
        return Promise.resolve({
          sampleRate: 16000,
          numberOfChannels: 1,
          length: frames,
          getChannelData: () => new Float32Array(frames),
        });
      }
    }
    Object.defineProperty(window, 'AudioContext', { value: DecodingAudioContext, configurable: true });
    const onComplete = jest.fn();
    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{ silenceDetection: false, timeSlice: 0, onTranscriptionComplete: onComplete }}
        />,
      );
    });
    await act(async () => {
      await currentHook().startRecording();
    });
    mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
    setNow(2000);
    await act(async () => {
      await currentHook().stopRecording();
      for (let i = 0; i < 10 && !onComplete.mock.calls.length; i += 1) await flushPromises();
    });

    expect(onComplete).toHaveBeenCalledWith('hello world');
    expect(currentHook().status).toBe(RECORDING_STATUS.READY);
    const sizes = mockWorkerFetch.mock.calls.map(
      ([, request]) => fileFixture(formDataFixture(presentFixture(request).body).get('file')).size,
    );
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.max(...sizes)).toBeLessThan(TRANSCRIBE_MAX_UPLOAD_BYTES);
  });

  it('keeps showing the error when the recording cannot be transcribed', async () => {
    mockWorkerFetch.mockResolvedValueOnce({
      ok: false,
      status: 413,
      json: async () => ({ error: 'Maximum content size limit exceeded.' }),
    });
    const onComplete = jest.fn();
    const onError = jest.fn();
    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{ silenceDetection: false, onTranscriptionComplete: onComplete, onError }}
        />,
      );
    });
    await act(async () => {
      await currentHook().startRecording();
    });
    mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
    setNow(2000);
    await act(async () => {
      await currentHook().stopRecording();
      await flushPromises();
      await flushPromises();
    });

    expect(currentHook().status).toBe(RECORDING_STATUS.ERROR);
    // People read a plain sentence; the provider's own words go to onError.
    expect(currentHook().errorMessage).toBe('Couldn’t transcribe the recording. Try again.');
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Maximum content size limit exceeded.' }));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('shows no error for a transcription that a second stop replaced', async () => {
    // The first upload waits until it is cancelled; the second answers.
    mockWorkerFetch.mockImplementationOnce(
      (url, request) =>
        new Promise((resolve, reject) => {
          presentFixture(request?.signal).addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const onComplete = jest.fn();
    const onError = jest.fn();
    act(() => {
      presentFixture(root).render(
        <WhisperHarness
          ref={ref}
          options={{ silenceDetection: false, onTranscriptionComplete: onComplete, onError }}
        />,
      );
    });
    await act(async () => {
      await currentHook().startRecording();
    });
    mockAudioContext(currentHook().audioContextRef.current).state = 'closed';
    setNow(2000);
    await act(async () => {
      await currentHook().stopRecording();
      await flushPromises();
      await flushPromises();
    });
    expect(fetchWorkerWithAuth).toHaveBeenCalledTimes(1);
    await act(async () => {
      await currentHook().stopRecording();
      for (let i = 0; i < 10 && !onComplete.mock.calls.length; i += 1) await flushPromises();
    });

    expect(fetchWorkerWithAuth).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenCalledWith('hello world');
    expect(currentHook().errorMessage).toBe('');
    expect(currentHook().status).toBe(RECORDING_STATUS.READY);
    expect(onError).not.toHaveBeenCalled();
  });
});
