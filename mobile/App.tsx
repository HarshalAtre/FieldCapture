import React, {useEffect, useState} from 'react';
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
  canStopSession: false,
  message: 'Loading DAT bridge...',
};

function App() {
  const [state, setState] = useState(initialState);

  function showError(reason: unknown) {
    const message = reason instanceof Error ? reason.message : String(reason);
    setState(current => ({...current, error: message}));
  }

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
  }, []);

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
        </View>

        <Text style={styles.message}>{state.message}</Text>
        {state.error ? <Text style={styles.error}>{state.error}</Text> : null}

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

        {state.lastCaptureUri ? (
          <View style={styles.captureBlock}>
            <Image source={{uri: state.lastCaptureUri}} style={styles.capture} />
            <Text>Captured frames: {state.captureCount}</Text>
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
  button: {marginTop: 8},
  actions: {flexDirection: 'row', gap: 12},
  actionButton: {flex: 1},
  captureBlock: {gap: 8},
  capture: {width: '100%', height: 220, resizeMode: 'contain', backgroundColor: '#eeeeee'},
  note: {marginTop: 8, color: '#666666', fontSize: 12},
});

export default App;
