import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Button,
  Image,
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {
  loadJobRecord,
  recordDamage,
  recordNameplate,
  recordNote,
  saveJobRecord,
  type JobRecord,
} from './src/jobRecord';

type DatState = {
  registrationState: string;
  deviceCount: number;
  sessionState: string;
  streamState: string;
  speechState: string;
  mockDeviceReady: boolean;
  isSettingUpMock: boolean;
  canStartSession: boolean;
  canPauseSession: boolean;
  canResumeSession: boolean;
  canSimulateDisconnect: boolean;
  canRecoverConnection: boolean;
  canCapture: boolean;
  isCapturing: boolean;
  captureCount: number;
  lastCaptureUri?: string;
  lastTranscript: string;
  transcriptConfidence: number;
  transcriptId: number;
  qualityStatus: string;
  qualityMessage: string;
  brightnessScore: number;
  blurScore: number;
  framingScore: number;
  extractionStatus: string;
  ocrText: string;
  ocrLinesJson: string;
  ocrId: number;
  previewUri?: string;
  previewGuidance: string;
  canStopSession: boolean;
  message: string;
  error?: string;
};

type DatNativeModule = {
  getState(): Promise<DatState>;
  setupMockDevice(): Promise<DatState>;
  startSession(): Promise<boolean>;
  pauseSession(): Promise<boolean>;
  resumeSession(): Promise<boolean>;
  simulateDisconnect(): Promise<boolean>;
  recoverConnection(): Promise<boolean>;
  captureFrame(captureType: string): Promise<string>;
  stopSession(): Promise<boolean>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
};

const DatModule = NativeModules.DatModule as DatNativeModule | undefined;

const initialState: DatState = {
  registrationState: 'UNAVAILABLE',
  deviceCount: 0,
  sessionState: 'IDLE',
  streamState: 'STOPPED',
  speechState: 'STOPPED',
  mockDeviceReady: false,
  isSettingUpMock: false,
  canStartSession: false,
  canPauseSession: false,
  canResumeSession: false,
  canSimulateDisconnect: false,
  canRecoverConnection: false,
  canCapture: false,
  isCapturing: false,
  captureCount: 0,
  lastTranscript: '',
  transcriptConfidence: -1,
  transcriptId: 0,
  qualityStatus: 'NOT_CHECKED',
  qualityMessage: 'Capture a frame to run the quality check.',
  brightnessScore: -1,
  blurScore: -1,
  framingScore: -1,
  extractionStatus: 'NOT_STARTED',
  ocrText: '',
  ocrLinesJson: '[]',
  ocrId: 0,
  previewGuidance: 'Waiting for the DAT camera stream.',
  canStopSession: false,
  message: 'Loading DAT bridge...',
};

function App() {
  const [state, setState] = useState(initialState);
  const [lastCommand, setLastCommand] = useState<ParsedCommand>();
  const [nameplateAttempts, setNameplateAttempts] = useState<NameplateExtraction[]>([]);
  const [job, setJob] = useState<JobRecord>();
  const [jobLoaded, setJobLoaded] = useState(false);
  const [showJobJson, setShowJobJson] = useState(false);
  const nameplate = useMemo(
    () => combineNameplateAttempts(nameplateAttempts),
    [nameplateAttempts],
  );
  const handledTranscriptId = useRef(0);
  const handledOcrId = useRef(0);
  const handledJobOcrId = useRef(0);
  const handledCaptureCount = useRef(0);
  const pendingDamage = useRef<ParsedCommand | undefined>(undefined);

  const showError = useCallback((reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    setState(current => ({...current, error: message}));
  }, []);

  async function setupMockDevice() {
    if (!DatModule) {
      throw new Error('DAT native bridge is unavailable.');
    }

    if (Platform.OS === 'android') {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
        {
          title: 'Camera access',
          message: 'FieldCapture uses the phone camera as the mock glasses feed.',
          buttonPositive: 'Allow',
          buttonNegative: 'Cancel',
        },
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('Camera permission is required for the mock glasses feed.');
      }

      const microphonePermission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: 'Microphone access',
          message: 'FieldCapture uses the phone microphone for mock voice commands.',
          buttonPositive: 'Allow',
          buttonNegative: 'Cancel',
        },
      );
      if (microphonePermission !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('Microphone permission is required for voice commands.');
      }
    }

    await DatModule.setupMockDevice();
  }

  useEffect(() => {
    loadJobRecord()
      .then(storedJob => {
        setJob(storedJob);
        setJobLoaded(true);
      })
      .catch(showError);
  }, [showError]);

  useEffect(() => {
    if (jobLoaded && job) {
      saveJobRecord(job).catch(showError);
    }
  }, [job, jobLoaded, showError]);

  useEffect(() => {
    if (!DatModule) {
      setState(current => ({
        ...current,
        message: 'DAT native bridge is unavailable.',
        error: 'Run the Android build instead of a web preview.',
      }));
      return;
    }

    DatModule.getState().then(setState).catch(showError);
    const events = new NativeEventEmitter(DatModule);
    const subscription = events.addListener('DatStateChanged', nextState => {
      setState(nextState as DatState);
    });
    return () => subscription.remove();
  }, [showError]);

  useEffect(() => {
    if (
      state.transcriptId === 0 ||
      state.transcriptId <= handledTranscriptId.current
    ) {
      return;
    }

    handledTranscriptId.current = state.transcriptId;
    const command = parseVoiceCommand(
      state.lastTranscript,
      state.transcriptConfidence,
    );
    setLastCommand(command);

    if (command.type === 'note' && command.text) {
      setJob(current =>
        current
          ? recordNote(current, command.text!, command.confidence)
          : current,
      );
    }

    if (command.type === 'capture_damage') {
      pendingDamage.current = command;
    }

    if (command.type === 'capture_nameplate' || command.type === 'capture_damage') {
      const captureType =
        command.type === 'capture_nameplate' ? 'nameplate' : 'damage';
      DatModule?.captureFrame(captureType).catch(showError);
    }
  }, [state.transcriptId, state.lastTranscript, state.transcriptConfidence, showError]);

  useEffect(() => {
    if (state.ocrId === 0 || state.ocrId <= handledOcrId.current) {
      return;
    }
    handledOcrId.current = state.ocrId;
    const attempt = parseNameplate(state.ocrText, state.ocrLinesJson);
    setNameplateAttempts(current => [...current, attempt]);
  }, [state.ocrId, state.ocrText, state.ocrLinesJson]);

  useEffect(() => {
    if (
      !nameplate ||
      !state.lastCaptureUri ||
      state.qualityStatus !== 'ACCEPTED' ||
      state.ocrId === 0 ||
      state.ocrId <= handledJobOcrId.current
    ) {
      return;
    }

    handledJobOcrId.current = state.ocrId;
    setJob(current =>
      current
        ? recordNameplate(current, nameplate, state.lastCaptureUri!, {
            brightness: state.brightnessScore,
            blur: state.blurScore,
            centerDetail: state.framingScore,
          })
        : current,
    );
  }, [
    nameplate,
    state.ocrId,
    state.lastCaptureUri,
    state.qualityStatus,
    state.brightnessScore,
    state.blurScore,
    state.framingScore,
  ]);

  useEffect(() => {
    if (
      state.captureCount === 0 ||
      state.captureCount <= handledCaptureCount.current
    ) {
      return;
    }
    handledCaptureCount.current = state.captureCount;
    const command = pendingDamage.current;
    pendingDamage.current = undefined;

    if (
      command?.type !== 'capture_damage' ||
      state.qualityStatus !== 'ACCEPTED' ||
      !state.lastCaptureUri
    ) {
      return;
    }

    setJob(current =>
      current
        ? recordDamage(
            current,
            command.room ?? '',
            command.surface ?? '',
            command.confidence,
            state.lastCaptureUri!,
            {
              brightness: state.brightnessScore,
              blur: state.blurScore,
              centerDetail: state.framingScore,
            },
          )
        : current,
    );
  }, [
    state.captureCount,
    state.qualityStatus,
    state.lastCaptureUri,
    state.brightnessScore,
    state.blurScore,
    state.framingScore,
  ]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>FieldCapture</Text>
        <Text style={styles.subtitle}>React Native + DAT 1.0.1</Text>

        <View style={styles.statusBlock}>
          <Status label="Registration" value={state.registrationState} />
          <Status label="Devices" value={String(state.deviceCount)} />
          <Status label="Session" value={state.sessionState} />
          <Status label="Camera" value={state.streamState} />
          <Status label="Voice" value={state.speechState} />
        </View>

        <Text style={styles.message}>{state.message}</Text>
        {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
        {state.lastTranscript ? (
          <Text style={styles.transcript}>Heard: {state.lastTranscript}</Text>
        ) : null}

        {state.previewUri ? (
          <View style={styles.previewBlock}>
            <Text style={styles.commandTitle}>DAT alignment preview (~1 FPS)</Text>
            <Image source={{uri: state.previewUri}} style={styles.preview} />
            <Text>{state.previewGuidance}</Text>
          </View>
        ) : null}

        <View style={styles.button}>
          <Button
            title={state.isSettingUpMock ? 'Setting up...' : 'Set up mock glasses'}
            disabled={state.mockDeviceReady || state.isSettingUpMock}
            onPress={() => setupMockDevice().catch(showError)}
          />
        </View>

        <View style={styles.actions}>
          <View style={styles.actionButton}>
            <Button
              title="Start"
              disabled={!state.canStartSession}
              onPress={() => DatModule?.startSession().catch(showError)}
            />
          </View>
          <View style={styles.actionButton}>
            <Button
              title="Pause"
              disabled={!state.canPauseSession}
              onPress={() => DatModule?.pauseSession().catch(showError)}
            />
          </View>
        </View>

        <View style={styles.actions}>
          <View style={styles.actionButton}>
            <Button
              title="Resume"
              disabled={!state.canResumeSession}
              onPress={() => DatModule?.resumeSession().catch(showError)}
            />
          </View>
          <View style={styles.actionButton}>
            <Button
              title="Stop"
              disabled={!state.canStopSession}
              onPress={() => DatModule?.stopSession().catch(showError)}
            />
          </View>
        </View>

        <View style={styles.actions}>
          <View style={styles.actionButton}>
            <Button
              title="Drop connection"
              disabled={!state.canSimulateDisconnect}
              onPress={() => DatModule?.simulateDisconnect().catch(showError)}
            />
          </View>
          <View style={styles.actionButton}>
            <Button
              title="Recover"
              disabled={!state.canRecoverConnection}
              onPress={() => DatModule?.recoverConnection().catch(showError)}
            />
          </View>
        </View>

        <View style={styles.button}>
          <Button
            title={state.isCapturing ? 'Capturing...' : 'Capture nameplate'}
            disabled={!state.canCapture}
            onPress={() => DatModule?.captureFrame('nameplate').catch(showError)}
          />
        </View>

        <View style={styles.qualityBlock}>
          <Text
            style={
              state.qualityStatus === 'RETAKE'
                ? styles.qualityRetake
                : state.qualityStatus === 'ACCEPTED'
                  ? styles.qualityAccepted
                  : styles.commandTitle
            }>
            Quality: {state.qualityStatus}
          </Text>
          <Text>{state.qualityMessage}</Text>
          {state.brightnessScore >= 0 ? (
            <Text>
              Brightness {state.brightnessScore.toFixed(1)} · Blur{' '}
              {state.blurScore.toFixed(1)} · Center detail{' '}
              {(state.framingScore * 100).toFixed(0)}%
            </Text>
          ) : null}
        </View>

        {state.lastCaptureUri ? (
          <View style={styles.captureBlock}>
            <Image source={{uri: state.lastCaptureUri}} style={styles.capture} />
            <Text>Captured frames: {state.captureCount}</Text>
          </View>
        ) : null}

        {state.extractionStatus !== 'NOT_STARTED' ? (
          <View style={styles.commandBlock}>
            <Text style={styles.commandTitle}>
              Nameplate extraction: {state.extractionStatus}
            </Text>
            {nameplate ? (
              <>
                {nameplate.needsRetake ? (
                  <Text style={styles.qualityRetake}>
                    Move closer and retake: missing {nameplate.missingFields.join(', ')}.
                  </Text>
                ) : null}
                <Text>Combined accepted captures: {nameplate.attempts}</Text>
                <Text style={styles.commandJson}>
                  {JSON.stringify(nameplate, null, 2)}
                </Text>
              </>
            ) : null}
            {state.ocrText ? <Text>OCR: {state.ocrText}</Text> : null}
          </View>
        ) : null}

        <View style={styles.commandBlock}>
          <Text style={styles.commandTitle}>Voice commands</Text>
          <Text>“capture nameplate”</Text>
          <Text>“capture damage, kitchen, north wall”</Text>
          <Text>“note: subfloor soft by the cabinet”</Text>
          {lastCommand ? (
            <Text style={styles.commandJson}>
              {JSON.stringify(lastCommand, null, 2)}
            </Text>
          ) : null}
        </View>

        {job ? (
          <View style={styles.commandBlock}>
            <Text style={styles.commandTitle}>Current job</Text>
            <Text>Job ID: {job.jobId}</Text>
            <Text>Evidence: {job.evidence.length}</Text>
            <Text>Notes: {job.notes.length}</Text>
            <Text>
              Pending uploads:{' '}
              {job.evidence.filter(item => item.uploadStatus === 'pending').length}
            </Text>
            <Text>Draft line items: {job.draftLineItems.length}</Text>
            <Button
              title={showJobJson ? 'Hide job JSON' : 'Show job JSON'}
              onPress={() => setShowJobJson(current => !current)}
            />
            {showJobJson ? (
              <Text selectable style={styles.commandJson}>
                {JSON.stringify(job, null, 2)}
              </Text>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.note}>
          The phone camera is routed through Mock Device Kit as the glasses feed.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Status({label, value}: {label: string; value: string}) {
  return (
    <View style={styles.statusRow}>
      <Text>{label}:</Text>
      <Text style={styles.statusValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {flex: 1, backgroundColor: '#ffffff'},
  container: {flexGrow: 1, padding: 24, gap: 12},
  title: {fontSize: 28, fontWeight: '600'},
  subtitle: {color: '#555555'},
  statusBlock: {marginTop: 12, gap: 8},
  statusRow: {flexDirection: 'row', justifyContent: 'space-between'},
  statusValue: {fontWeight: '600'},
  message: {marginTop: 8},
  error: {color: '#b00020'},
  transcript: {fontWeight: '600'},
  button: {marginTop: 8},
  actions: {flexDirection: 'row', gap: 12},
  actionButton: {flex: 1},
  captureBlock: {gap: 8},
  capture: {width: '100%', height: 220, resizeMode: 'contain', backgroundColor: '#eeeeee'},
  previewBlock: {gap: 8, padding: 12, backgroundColor: '#f2f2f2'},
  preview: {width: '100%', height: 280, resizeMode: 'contain', backgroundColor: '#111111'},
  commandBlock: {gap: 4, padding: 12, backgroundColor: '#f2f2f2'},
  qualityBlock: {gap: 4, padding: 12, backgroundColor: '#f2f2f2'},
  qualityAccepted: {fontWeight: '600', color: '#087f23'},
  qualityRetake: {fontWeight: '600', color: '#b00020'},
  commandTitle: {fontWeight: '600'},
  commandJson: {marginTop: 8, fontFamily: 'monospace'},
  note: {marginTop: 8, color: '#666666', fontSize: 12},
});

export default App;

type ParsedCommand = {
  type: 'capture_nameplate' | 'capture_damage' | 'note' | 'unknown';
  confidence: number;
  room?: string;
  surface?: string;
  text?: string;
};

function parseVoiceCommand(transcript: string, confidence: number): ParsedCommand {
  const text = transcript.trim();
  const normalized = text.toLowerCase();
  const spokenWords = normalized
    .replace(/[,:.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const roundedConfidence = Number(confidence.toFixed(2));

  if (
    spokenWords === 'capture nameplate' ||
    spokenWords === 'capture name plate' ||
    spokenWords === 'capture name left' ||
    spokenWords === 'capture main plate'
  ) {
    return {type: 'capture_nameplate', confidence: roundedConfidence};
  }

  if (
    spokenWords.startsWith('capture damage ') ||
    spokenWords.startsWith('capture damaged ')
  ) {
    const details = text.replace(/^capture damage(?:d)?[,:]?\s*/i, '');
    const commaParts = details.split(',').map(part => part.trim()).filter(Boolean);
    if (commaParts.length >= 2) {
      return {
        type: 'capture_damage',
        confidence: roundedConfidence,
        room: commaParts[0],
        surface: commaParts.slice(1).join(', '),
      };
    }

    const words = details.split(/\s+/).filter(Boolean);
    return {
      type: 'capture_damage',
      confidence: roundedConfidence,
      room: words.shift() ?? '',
      surface: words.join(' '),
    };
  }

  if (
    normalized.startsWith('note:') ||
    normalized.startsWith('note ') ||
    normalized.startsWith('notes ')
  ) {
    return {
      type: 'note',
      confidence: roundedConfidence,
      text: text.replace(/^notes?:?\s*/i, ''),
    };
  }

  return {type: 'unknown', confidence: roundedConfidence, text};
}

type ExtractedField = {value: string | null; confidence: number};

type NameplateExtraction = {
  make: ExtractedField;
  model: ExtractedField;
  serialNumber: ExtractedField;
  manufactureDate: ExtractedField;
  needsRetake: boolean;
  missingFields: string[];
  attempts: number;
};

type OcrLine = {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

function parseNameplate(text: string, linesJson: string): NameplateExtraction {
  let lines: OcrLine[] = [];
  try {
    lines = JSON.parse(linesJson) as OcrLine[];
  } catch {
    lines = [];
  }

  const empty = (): ExtractedField => ({value: null, confidence: 0});
  const isUsefulValue = (value: string) =>
    /[a-z0-9]/i.test(value) &&
    !/^(model|amps|charge|source|frequency|phase|dimensions|serial|ser\.?\s*no)$/i.test(
      value,
    );

  const fieldBeside = (labelPattern: RegExp): ExtractedField => {
    const label = lines.find(line => labelPattern.test(line.text.trim()));
    if (!label) {
      return empty();
    }

    const inline = label.text.replace(labelPattern, '').trim();
    if (isUsefulValue(inline)) {
      return {value: inline, confidence: 0.9};
    }

    const labelCenter = (label.top + label.bottom) / 2;
    const labelHeight = Math.max(1, label.bottom - label.top);
    const beside = lines
      .filter(candidate => {
        if (candidate === label || candidate.left < label.right - 20) {
          return false;
        }
        const candidateCenter = (candidate.top + candidate.bottom) / 2;
        const candidateHeight = Math.max(1, candidate.bottom - candidate.top);
        return (
          Math.abs(candidateCenter - labelCenter) <=
            Math.max(labelHeight, candidateHeight) &&
          isUsefulValue(candidate.text.trim())
        );
      })
      .sort((a, b) => a.left - b.left)[0];

    return beside
      ? {value: beside.text.trim(), confidence: 0.85}
      : empty();
  };

  const modelLabel = /^model(?:\s*(?:no|number))?\.?\s*[:#-]?\s*/i;
  const serialLabel =
    /^(?:ser(?:ial)?\s*(?:no|number)?|s\/n)\.?\s*[:#-]?\s*/i;
  const manufactureLabel =
    /^(?:manufactured?|mfg)(?:\s*date)?\.?\s*[:#-]?\s*/i;

  const model = fieldBeside(modelLabel);
  const serialNumber = fieldBeside(serialLabel);
  let manufactureDate = fieldBeside(manufactureLabel);

  if (!manufactureDate.value) {
    const date = text.match(/\b(?:19|20)\d{2}(?:[-/.](?:0?[1-9]|1[0-2]))?(?:[-/.]\d{1,2})?\b/);
    if (date) {
      manufactureDate = {value: date[0], confidence: 0.65};
    }
  }

  const excludedBrandWords =
    /model|amps|charge|source|frequency|phase|dimensions|serial|pressure|clearance|household|refrigerator/i;
  const brandLine = lines.find(line => {
    const value = line.text.trim();
    return (
      /^[A-Z][A-Z &.-]{1,19}$/.test(value) &&
      !excludedBrandWords.test(value)
    );
  });
  const make = brandLine
    ? {value: brandLine.text.trim(), confidence: 0.75}
    : empty();

  const missingFields = [
    !make.value ? 'make' : null,
    !model.value ? 'model' : null,
    !serialNumber.value ? 'serial number' : null,
    !manufactureDate.value ? 'manufacture date' : null,
  ].filter((field): field is string => field !== null);

  return {
    make,
    model,
    serialNumber,
    manufactureDate,
    needsRetake: missingFields.length > 0,
    missingFields,
    attempts: 1,
  };
}

function combineNameplateAttempts(
  attempts: NameplateExtraction[],
): NameplateExtraction | undefined {
  if (attempts.length === 0) {
    return undefined;
  }

  const choose = (field: keyof Pick<
    NameplateExtraction,
    'make' | 'model' | 'serialNumber' | 'manufactureDate'
  >): ExtractedField => {
    const groups = new Map<
      string,
      {value: string; count: number; confidence: number; score: number}
    >();

    for (const attempt of attempts) {
      const candidate = attempt[field];
      if (!candidate.value) {
        continue;
      }
      const key = candidate.value.toLowerCase().replace(/[^a-z0-9]/g, '');
      const existing = groups.get(key);
      groups.set(key, {
        value: candidate.value,
        count: (existing?.count ?? 0) + 1,
        confidence: Math.max(existing?.confidence ?? 0, candidate.confidence),
        score: (existing?.score ?? 0) + candidate.confidence,
      });
    }

    const best = [...groups.values()].sort(
      (a, b) => b.score - a.score || b.count - a.count,
    )[0];
    if (!best) {
      return {value: null, confidence: 0};
    }
    return {
      value: best.value,
      confidence: Math.min(0.98, best.confidence + (best.count - 1) * 0.04),
    };
  };

  const combined = {
    make: choose('make'),
    model: choose('model'),
    serialNumber: choose('serialNumber'),
    manufactureDate: choose('manufactureDate'),
  };
  const missingFields = [
    !combined.make.value ? 'make' : null,
    !combined.model.value ? 'model' : null,
    !combined.serialNumber.value ? 'serial number' : null,
    !combined.manufactureDate.value ? 'manufacture date' : null,
  ].filter((field): field is string => field !== null);

  return {
    ...combined,
    needsRetake: missingFields.length > 0,
    missingFields,
    attempts: attempts.length,
  };
}
