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
  changeUploadConnection,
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
  damageAnalysisStatus: string;
  damageType: string;
  damageTypeConfidence: number;
  damageRoughSize: string;
  damageSizeConfidence: number;
  damageAreaRatio: number;
  captureSource: 'mock_phone_camera' | 'imported_test_image';
  selectedTestImageUri?: string;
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
  selectMockCapturedImage(): Promise<string>;
  resetTestCase(): Promise<DatState>;
  runEvaluationBatch(): Promise<string>;
  saveEvaluationReport(reportJson: string): Promise<string>;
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
  damageAnalysisStatus: 'NOT_STARTED',
  damageType: '',
  damageTypeConfidence: 0,
  damageRoughSize: '',
  damageSizeConfidence: 0,
  damageAreaRatio: 0,
  captureSource: 'mock_phone_camera',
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
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResults, setBatchResults] = useState<BatchResult[]>();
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

  async function resetTestCase() {
    if (!DatModule) {
      throw new Error('DAT native bridge is unavailable.');
    }

    const nextState = await DatModule.resetTestCase();
    setNameplateAttempts([]);
    setLastCommand(undefined);
    handledCaptureCount.current = 0;
    pendingDamage.current = undefined;
    setState(nextState);
  }

  async function runEvaluationBatch() {
    if (!DatModule) {
      throw new Error('DAT native bridge is unavailable.');
    }

    setBatchRunning(true);
    try {
      const rawReport = JSON.parse(
        await DatModule.runEvaluationBatch(),
      ) as NativeBatchReport;
      const results = rawReport.results.map(item => ({
        ...item,
        nameplate:
          item.category === 'nameplate' && item.ocrText
            ? parseNameplate(item.ocrText, item.ocrLinesJson ?? '[]')
            : undefined,
      }));
      const report = {...rawReport, results};
      await DatModule.saveEvaluationReport(JSON.stringify(report, null, 2));
      setBatchResults(results);
    } finally {
      setBatchRunning(false);
    }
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
      DatModule?.captureFrame(captureType).catch(reason => {
        if (captureType === 'damage') {
          pendingDamage.current = undefined;
        }
        showError(reason);
      });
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
        ? recordNameplate(current, nameplate, state.lastCaptureUri!, state.captureSource, {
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
    state.captureSource,
  ]);

  useEffect(() => {
    if (
      state.captureCount === 0 ||
      state.captureCount <= handledCaptureCount.current
    ) {
      return;
    }
    const command = pendingDamage.current;

    if (command?.type !== 'capture_damage') {
      handledCaptureCount.current = state.captureCount;
      return;
    }
    if (state.qualityStatus === 'RETAKE' || state.qualityStatus === 'ERROR') {
      handledCaptureCount.current = state.captureCount;
      pendingDamage.current = undefined;
      return;
    }
    if (
      state.qualityStatus !== 'ACCEPTED' ||
      state.damageAnalysisStatus !== 'DONE' ||
      !state.lastCaptureUri
    ) {
      return;
    }

    handledCaptureCount.current = state.captureCount;
    pendingDamage.current = undefined;
    setJob(current =>
      current
        ? recordDamage(
            current,
            command.room ?? '',
            command.surface ?? '',
            command.confidence,
            {
              value: state.damageType || null,
              confidence: state.damageTypeConfidence,
            },
            {
              value: state.damageRoughSize || null,
              confidence: state.damageSizeConfidence,
            },
            state.captureSource,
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
    state.damageAnalysisStatus,
    state.damageType,
    state.damageTypeConfidence,
    state.damageRoughSize,
    state.damageSizeConfidence,
    state.captureSource,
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

        <View style={styles.button}>
          <Button
            title="Choose imported test image"
            disabled={!state.mockDeviceReady || state.isCapturing}
            onPress={() => DatModule?.selectMockCapturedImage().catch(showError)}
          />
        </View>
        <View style={styles.button}>
          <Button
            title="Reset test case"
            disabled={state.isCapturing}
            onPress={() => resetTestCase().catch(showError)}
          />
        </View>
        <View style={styles.button}>
          <Button
            title={
              batchRunning
                ? 'Running 40-frame evaluation...'
                : 'Run 40-frame evaluation (developer tool)'
            }
            disabled={batchRunning}
            onPress={() => runEvaluationBatch().catch(showError)}
          />
        </View>
        <Text style={styles.note}>
          Uses the bundled original test images; not part of the normal technician workflow.
        </Text>
        {batchResults ? (
          <Text style={styles.note}>
            Evaluation complete: {batchResults.length} frames · accepted{' '}
            {batchResults.filter(item => item.qualityStatus === 'ACCEPTED').length} · retake{' '}
            {batchResults.filter(item => item.qualityStatus === 'RETAKE').length}
          </Text>
        ) : null}
        <Text style={styles.note}>
          Reset clears the current test result, not the saved job history.
        </Text>
        <Text style={styles.note}>
          Capture source: {state.captureSource}
        </Text>
        {state.selectedTestImageUri ? (
          <View style={styles.previewBlock}>
            <Text style={styles.commandTitle}>Selected mock capture image</Text>
            <Image source={{uri: state.selectedTestImageUri}} style={styles.preview} />
            <Text>
              Accessible evaluation mode uses this file; the real camera remains the separate DAT path.
            </Text>
          </View>
        ) : null}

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
                    Fields not detected: {nameplate.missingFields.join(', ')}. Retake only if they
                    are visible on the plate.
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

        {state.damageAnalysisStatus !== 'NOT_STARTED' ? (
          <View style={styles.commandBlock}>
            <Text style={styles.commandTitle}>
              Damage extraction: {state.damageAnalysisStatus}
            </Text>
            {state.damageAnalysisStatus === 'DONE' ? (
              <>
                <Text style={styles.commandTitle}>
                  {state.damageAreaRatio < 0.03
                    ? 'No clear damage found'
                    : `Possible damage flagged - ${
                        state.damageTypeConfidence >= 0.75
                          ? 'HIGH'
                          : state.damageTypeConfidence >= 0.6
                            ? 'MEDIUM'
                            : 'LOW'
                      } confidence`}
                </Text>
                <Text>
                  Type: {state.damageType} ({state.damageTypeConfidence.toFixed(2)})
                </Text>
                <Text>
                  Rough size: {state.damageRoughSize} ({state.damageSizeConfidence.toFixed(2)})
                </Text>
                <Text>
                  Different-colour area estimate: {(state.damageAreaRatio * 100).toFixed(1)}%
                </Text>
                <Text style={styles.note}>
                  Background and material changes can inflate this visual estimate. Physical
                  dimensions need a reference or depth sensor.
                </Text>
              </>
            ) : null}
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
            <Text>
              Upload connection: {job.uploadConnection.toUpperCase()}
            </Text>
            <View style={styles.actions}>
              <View style={styles.actionButton}>
                <Button
                  title="Simulate offline"
                  disabled={job.uploadConnection === 'offline'}
                  onPress={() =>
                    setJob(current =>
                      current ? changeUploadConnection(current, 'offline') : current,
                    )
                  }
                />
              </View>
              <View style={styles.actionButton}>
                <Button
                  title="Restore uploads"
                  disabled={job.uploadConnection === 'online'}
                  onPress={() =>
                    setJob(current =>
                      current ? changeUploadConnection(current, 'online') : current,
                    )
                  }
                />
              </View>
            </View>
            <Text style={styles.note}>
              {job.uploadConnection === 'offline'
                ? 'New evidence stays queued on this device, including across app restarts.'
                : 'New evidence uploads immediately; restoring sends every queued capture.'}
            </Text>
            <Text>Evidence: {job.evidence.length}</Text>
            <Text>Notes: {job.notes.length}</Text>
            <Text>
              Pending uploads:{' '}
              {job.evidence.filter(item => item.uploadStatus === 'pending').length}
            </Text>
            <Text>
              Uploaded evidence:{' '}
              {job.evidence.filter(item => item.uploadStatus === 'uploaded').length}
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

type NativeBatchItem = {
  fileName: string;
  category: 'nameplate' | 'damage' | 'low_light' | 'blur' | 'unknown';
  qualityStatus: 'ACCEPTED' | 'RETAKE';
  brightness: number;
  blur: number;
  centerDetail: number;
  issues: string[];
  latencyMs: number;
  ocrText?: string;
  ocrLinesJson?: string;
  damageType?: string;
  damageTypeConfidence?: number;
  damageRoughSize?: string;
  damageSizeConfidence?: number;
  damageAreaRatio?: number;
};

type NativeBatchReport = {
  generatedAt: string;
  imageCount: number;
  results: NativeBatchItem[];
};

type BatchResult = NativeBatchItem & {
  nameplate?: NameplateExtraction;
};

function parseVoiceCommand(transcript: string, confidence: number): ParsedCommand {
  const text = transcript.trim();
  const normalized = text.toLowerCase();
  const spokenWords = normalized
    .replace(/[,:.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const roundedConfidence =
    confidence > 0 ? Number(confidence.toFixed(2)) : 0.5;
  const normalizeSurface = (value: string) =>
    value.replace(/\b(north|south|east|west)\s+hall\b/gi, '$1 wall');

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
        surface: normalizeSurface(commaParts.slice(1).join(', ')),
      };
    }

    const words = details.split(/\s+/).filter(Boolean);
    return {
      type: 'capture_damage',
      confidence: roundedConfidence,
      room: words.shift() ?? '',
      surface: normalizeSurface(words.join(' ')),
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

  const visuallySortedLines = [...lines].sort(
    (a, b) => a.top - b.top || a.left - b.left,
  );

  const empty = (): ExtractedField => ({value: null, confidence: 0});
  const isUsefulValue = (value: string) =>
    /[a-z0-9]/i.test(value) &&
    !/^(model|amps|charge|source|frequency|phase|dimensions|serial|ser\.?\s*no)$/i.test(
      value,
    );

  const fieldBeside = (labelPattern: RegExp): ExtractedField => {
    const labels = lines.filter(line => labelPattern.test(line.text.trim()));
    for (const label of labels) {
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
        .sort((a, b) => {
          const aCenter = (a.top + a.bottom) / 2;
          const bCenter = (b.top + b.bottom) / 2;
          return (
            Math.abs(aCenter - labelCenter) -
              Math.abs(bCenter - labelCenter) ||
            a.left - b.left
          );
        })[0];

      if (beside) {
        return {value: beside.text.trim(), confidence: 0.85};
      }
    }
    return empty();
  };

  const primaryModelLabel =
    /^(?:(?:adaptor\s+)?modell?\s+(?:no|number)|modell?\/year|[i1]tem\s*(?:no|number)|(?:adaptor\s+)?modell?(?=\s*[:#-]))\.?\s*[:#-]?\s*/i;
  const genericModelLabel =
    /^(?:frame|s?typ(?:e)?|(?:t)?ype)(?:\s*(?:no|number))?\.?\s*[:#-]?\s*/i;
  const serialLabel =
    /^(?:ser(?:ial)?\s*(?:no|number)?|s\s*[/#.]?\s*n|sr\.?\s*no|n[º°]|(?:gear\s+)?(?:unit|unt)\s*(?:no|number)?)\.?\s*[:#-]?\s*/i;
  const manufactureLabel =
    /^(?:month\s+(?:and|&)\s+year\s+of\s+manufacture|manufactur(?:e|ing)\s+date|mfg\s+date|date|hergestellt\s+am)\s*[:#-]?\s*/i;

  const cleanModelValue = (value: string) => {
    let cleaned = value
      .replace(/^\s*[:#-]\s*/, '')
      .replace(/([A-Z0-9])\\(?=[A-Z0-9])/gi, '$1-')
      .replace(/\slII$/, ' III')
      .trim();
    const compact = cleaned.replace(/\s+/g, '');
    const digitCount = (compact.match(/\d/g) ?? []).length;
    if (/^[A-Z0-9()./-]+$/i.test(compact) && digitCount >= 2) {
      cleaned = cleaned.replace(/O/g, '0');
    }
    return cleaned;
  };

  let model = fieldBeside(primaryModelLabel);
  if (!model.value) {
    model = fieldBeside(genericModelLabel);
  }
  let modelYear: string | undefined;
  if (model.value) {
    const yearAtEnd = model.value.match(/[|I1]?((?:19|20)\d{2})\s*$/);
    modelYear = yearAtEnd?.[1];
    model = {
      ...model,
      value: cleanModelValue(
        model.value
          .replace(/[|I1]?(?:19|20)\d{2}\s*$/, '')
          .replace(/\s+fab\.?\s*(?:no|number).*$/i, '')
          .trim(),
      ),
    };
  }

  const inlineSerial = visuallySortedLines
    .map(line => line.text.match(serialLabel))
    .find(
      (match): match is RegExpMatchArray =>
        Boolean(match?.input?.slice(match[0].length).trim()),
    );
  let serialNumber: ExtractedField = inlineSerial
    ? {
        value:
          inlineSerial.input
            ?.slice(inlineSerial[0].length)
            .replace(/\s+(?:RMN|P\/N|IMEI)\b.*$/i, '')
            .trim() ?? null,
        confidence: 0.9,
      }
    : fieldBeside(serialLabel);
  if (!serialNumber.value) {
    const labelledSerial = lines
      .map(line =>
        line.text.match(
          /(?:ser(?:ial)?\s*(?:no|number)?|s\/n|fab\.?\s*(?:no|number))\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{1,})/i,
        ),
      )
      .find((match): match is RegExpMatchArray => Boolean(match));
    if (labelledSerial && !/^(?:no|number)$/i.test(labelledSerial[1])) {
      serialNumber = {value: labelledSerial[1], confidence: 0.82};
    }
  }
  if (!serialNumber.value) {
    const longUnlabelledNumber = [...lines]
      .sort((a, b) => a.top - b.top || a.left - b.left)
      .map(line => line.text.trim())
      .find(value => /^\d{7,14}$/.test(value));
    if (longUnlabelledNumber) {
      serialNumber = {value: longUnlabelledNumber, confidence: 0.55};
    }
  }

  const monthAndYear = text.match(
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[-\s/.]+(?:19|20)\d{2}\b/i,
  );
  let manufactureDate: ExtractedField = modelYear
    ? {value: modelYear, confidence: 0.88}
    : monthAndYear
      ? {value: monthAndYear[0], confidence: 0.88}
      : fieldBeside(manufactureLabel);
  if (manufactureDate.value) {
    manufactureDate = {
      ...manufactureDate,
      value: manufactureDate.value.replace(/^mai\b/i, 'May'),
    };
  }

  if (!manufactureDate.value) {
    const datedLine = lines.find(line => {
      const yearIndex = line.text.search(/\b(?:19|20)\d{2}\b/);
      if (yearIndex < 0) {
        return false;
      }
      const serialIndex = line.text.search(/\b(?:serial|ser\.?|fab\.?)\b/i);
      return serialIndex < 0 || yearIndex < serialIndex;
    });
    const date = datedLine?.text.match(
      /\b(?:19|20)\d{2}(?:[-/.](?:0?[1-9]|1[0-2]))?(?:[-/.]\d{1,2})?\b/,
    );
    if (date?.[0]) {
      manufactureDate = {value: date[0], confidence: 0.65};
    }
  }

  const excludedBrandWords =
    /\b(?:model|modell|amps|charge|source|frequency|phase|dimensions|serial|pressure|clearance|household|refrigerator|adapter|input|output|date|mfg|frame|type|navy|made in)\b|motor$|^out$/i;
  const brandLine = visuallySortedLines.find(line => {
      const value = line.text.trim();
      return (
        /^[A-Z][A-Z &.'/-]{2,39}$/i.test(value) &&
        !/\d/.test(value) &&
        !excludedBrandWords.test(value)
      );
    });
  let brandValue = brandLine?.text.trim();
  if (brandLine) {
    const brandIndex = visuallySortedLines.indexOf(brandLine);
    const nextLine = visuallySortedLines[brandIndex + 1];
    const verticalGap = nextLine ? nextLine.top - brandLine.bottom : Number.MAX_VALUE;
    if (
      nextLine &&
      verticalGap <= Math.max(30, brandLine.bottom - brandLine.top) &&
      /\b(?:corp(?:oration)?|inc|ltd|limited|company|co\.)\b/i.test(nextLine.text) &&
      !/\d/.test(nextLine.text)
    ) {
      brandValue = `${brandValue} ${nextLine.text.trim()}`;
    }
  }
  const labelledMake = fieldBeside(/^brand(?:\s+name)?\s*[:#-]?\s*/i);
  const marketedMake = visuallySortedLines
    .map(line =>
      line.text.match(
        /(?:marketed|arksted)\s+by\s*:\s*([A-Z][A-Z0-9]*(?:\s+1MG)?)/i,
      ),
    )
    .find((match): match is RegExpMatchArray => Boolean(match))?.[1];
  const emailMake = Array.from(
    text.matchAll(/@([a-z][a-z0-9-]{2,})\.(?:com|in)\b/gi),
  )
    .map(match => match[1])
    .filter(domain => !/^(?:gmail|hotmail|outlook|yahoo)$/i.test(domain))
    .at(-1);
  const productTitleMake = visuallySortedLines
    .map(line =>
      line.text.match(
        /^([A-Z][A-Z0-9.+-]{1,15})\s+(?:TechLife\b.*|Laptop\b)/i,
      ),
    )
    .find((match): match is RegExpMatchArray => Boolean(match))?.[1];
  let make: ExtractedField = labelledMake.value
    ? labelledMake
    : marketedMake
      ? {value: marketedMake, confidence: 0.82}
      : emailMake
        ? {value: emailMake, confidence: 0.65}
        : productTitleMake
          ? {value: productTitleMake, confidence: 0.7}
          : brandValue
            ? {value: brandValue, confidence: 0.75}
            : empty();
  if (make.value) {
    make = {...make, value: make.value.replace(/^\s*[:#-]\s*/, '').trim()};
  }

  // Some older plates put a short Roman-numeral model at the end of the maker line.
  const makerWithModel = brandValue?.match(
    /^(.{3,}?)\s+([A-Z]\s+[IVXLCDM]{1,8})$/,
  );
  if (makerWithModel) {
    make = {value: makerWithModel[1], confidence: 0.65};
    if (!model.value) {
      model = {value: makerWithModel[2], confidence: 0.6};
    }
  }

  if (!model.value) {
    const productLineIndex = visuallySortedLines.findIndex(line =>
      /\b(?:meter|monitor)\b/i.test(line.text),
    );
    const productLine = visuallySortedLines[productLineIndex];
    if (productLine) {
      const candidate = visuallySortedLines
        .slice(productLineIndex + 1)
        .find(
          line =>
            line.top - productLine.bottom <= 200 &&
            /[a-z]/i.test(line.text) &&
            !/\b(?:power|store|input|output|year|date|battery)\b/i.test(
              line.text,
            ),
        );
      if (candidate) {
        model = {
          value: cleanModelValue(candidate.text.trim()),
          confidence: 0.6,
        };
      }
    }
  }

  if (!model.value) {
    const compactCodes = [...lines]
      .sort((a, b) => a.top - b.top || a.left - b.left)
      .filter(line => !/\b(?:input|output|hz|kw|hp|rpm|volt|amp)\b/i.test(line.text))
      .flatMap(line => line.text.match(/\b[A-Z0-9]+(?:[()./-][A-Z0-9.()-]+)*\b/gi) ?? [])
      .filter(value => /[a-z]/i.test(value) && /\d/.test(value))
      .filter(value => value.length >= 3 && value.length <= 16)
      .filter(value => !/^(?:19|20)\d{2}$/.test(value))
      .filter(value => !/(?:hz|kw|hp|rpm|v|a|w|min)$/i.test(value));
    if (compactCodes[0]) {
      model = {value: cleanModelValue(compactCodes[0]), confidence: 0.55};
    }
  }

  if (model.value && make.value) {
    const escapedMake = make.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    model = {
      ...model,
      value: model.value
        .replace(new RegExp(`^${escapedMake}\\s+`, 'i'), '')
        .trim(),
    };
  }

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
