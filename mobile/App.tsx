import React, {useCallback, useEffect, useRef, useState} from 'react';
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
  captureFrame(): Promise<string>;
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
  canStopSession: false,
  message: 'Loading DAT bridge...',
};

function App() {
  const [state, setState] = useState(initialState);
  const [lastCommand, setLastCommand] = useState<ParsedCommand>();
  const handledTranscriptId = useRef(0);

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

    if (command.type === 'capture_nameplate' || command.type === 'capture_damage') {
      DatModule?.captureFrame().catch(showError);
    }
  }, [state.transcriptId, state.lastTranscript, state.transcriptConfidence, showError]);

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
            title={state.isCapturing ? 'Capturing...' : 'Capture frame'}
            disabled={!state.canCapture}
            onPress={() => DatModule?.captureFrame().catch(showError)}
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
