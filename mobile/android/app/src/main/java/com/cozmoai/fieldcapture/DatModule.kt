package com.cozmoai.fieldcapture

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.session.DeviceSession
import com.meta.wearable.dat.core.session.DeviceSessionState
import com.meta.wearable.dat.core.types.RegistrationState
import com.meta.wearable.dat.mockdevice.MockDeviceKit
import com.meta.wearable.dat.mockdevice.api.GlassesModel
import com.meta.wearable.dat.mockdevice.api.MockGlasses
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class DatModule(
    private val context: ReactApplicationContext,
) : ReactContextBaseJavaModule(context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mockDeviceKit = MockDeviceKit.getInstance(context.applicationContext)

    private var registrationState = RegistrationState.UNAVAILABLE
    private var deviceCount = 0
    private var sessionState = DeviceSessionState.IDLE
    private var mockDeviceReady = false
    private var isSettingUpMock = false
    private var isCreatingSession = false
    private var connectionDropped = false
    private var sessionWanted = false
    private var recoveryRequested = false
    private var message = "Set up the mock glasses to begin."
    private var error: String? = null
    private var listenerCount = 0

    private var session: DeviceSession? = null
    private var mockGlasses: MockGlasses? = null
    private var sessionStateJob: Job? = null
    private var sessionErrorJob: Job? = null

    init {
        scope.launch {
            Wearables.registrationState.collect { state ->
                registrationState = state
                emitState()
            }
        }

        scope.launch {
            Wearables.devices.collect { devices ->
                deviceCount = devices.size
                emitState()
                restartAfterDropIfNeeded()
            }
        }
    }

    override fun getName(): String = NAME

    @ReactMethod
    fun getState(promise: Promise) {
        promise.resolve(currentState())
    }

    @ReactMethod
    fun setupMockDevice(promise: Promise) {
        if (mockDeviceReady || isSettingUpMock) {
            promise.resolve(currentState())
            return
        }

        isSettingUpMock = true
        message = "Creating mock glasses..."
        error = null
        emitState()

        scope.launch {
            mockDeviceKit.enable()
            mockDeviceKit.pairGlasses(GlassesModel.RAYBAN_META).fold(
                onSuccess = { glasses ->
                    mockGlasses = glasses
                    glasses.powerOn()
                    glasses.unfold()
                    glasses.don()
                    mockDeviceReady = true
                    isSettingUpMock = false
                    message = "Mock glasses are powered on and ready."
                    emitState()
                    promise.resolve(currentState())
                },
                onFailure = { datError, _ ->
                    isSettingUpMock = false
                    message = "Mock setup failed."
                    error = datError.description
                    emitState()
                    promise.reject("MOCK_SETUP_FAILED", datError.description)
                },
            )
        }
    }

    @ReactMethod
    fun startSession(promise: Promise) {
        if (!canStartSession()) {
            promise.reject("SESSION_NOT_READY", "Mock glasses are not ready for a new session.")
            return
        }

        sessionWanted = true
        createAndStartSession(promise)
    }

    @ReactMethod
    fun pauseSession(promise: Promise) {
        val glasses = mockGlasses
        if (glasses == null || sessionState != DeviceSessionState.STARTED) {
            promise.reject("SESSION_NOT_STARTED", "The session must be started before pausing.")
            return
        }

        message = "Sending the mock pause gesture..."
        error = null
        emitState()
        glasses.services.captouch.tap()
        promise.resolve(true)
    }

    @ReactMethod
    fun resumeSession(promise: Promise) {
        val glasses = mockGlasses
        if (glasses == null || sessionState != DeviceSessionState.PAUSED || connectionDropped) {
            promise.reject("SESSION_NOT_PAUSED", "The session is not ready to resume.")
            return
        }

        message = "Sending the mock resume gesture..."
        error = null
        emitState()
        glasses.services.captouch.tap()
        promise.resolve(true)
    }

    @ReactMethod
    fun simulateDisconnect(promise: Promise) {
        val glasses = mockGlasses
        if (glasses == null ||
            (sessionState != DeviceSessionState.STARTED &&
                sessionState != DeviceSessionState.PAUSED)
        ) {
            promise.reject("SESSION_NOT_ACTIVE", "Start a session before simulating a drop.")
            return
        }

        connectionDropped = true
        message = "Mock connection dropped. Press Recover to reconnect."
        error = null
        emitState()
        glasses.powerOff()
        promise.resolve(true)
    }

    @ReactMethod
    fun recoverConnection(promise: Promise) {
        val glasses = mockGlasses
        if (glasses == null || !connectionDropped) {
            promise.resolve(false)
            return
        }

        recoveryRequested = true
        connectionDropped = false
        message = "Powering the mock glasses on and recovering the session..."
        error = null
        emitState()
        glasses.powerOn()
        glasses.unfold()
        glasses.don()
        restartAfterDropIfNeeded()
        promise.resolve(true)
    }

    @ReactMethod
    fun stopSession(promise: Promise) {
        sessionWanted = false
        recoveryRequested = false
        connectionDropped = false
        val activeSession = session
        if (activeSession == null) {
            promise.resolve(false)
            return
        }

        message = "Stopping DAT session..."
        emitState()
        activeSession.stop()
        promise.resolve(true)
    }

    @ReactMethod
    fun addListener(eventName: String) {
        if (eventName == STATE_EVENT) listenerCount += 1
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        listenerCount = (listenerCount - count).coerceAtLeast(0)
    }

    private fun observeSession(createdSession: DeviceSession) {
        sessionStateJob?.cancel()
        sessionErrorJob?.cancel()

        sessionStateJob = scope.launch {
            createdSession.state.collect { state ->
                sessionState = state
                message = when (state) {
                    DeviceSessionState.IDLE -> "Session created."
                    DeviceSessionState.STARTING -> "Connecting to mock glasses..."
                    DeviceSessionState.STARTED -> {
                        recoveryRequested = false
                        "DAT session started."
                    }
                    DeviceSessionState.PAUSED -> if (connectionDropped) {
                        "Connection dropped. Session is waiting for recovery."
                    } else {
                        "DAT session paused."
                    }
                    DeviceSessionState.STOPPING -> "DAT session is stopping..."
                    DeviceSessionState.STOPPED -> "DAT session stopped."
                }

                if (state == DeviceSessionState.STOPPED && session === createdSession) {
                    session = null
                    restartAfterDropIfNeeded()
                }
                emitState()
            }
        }

        sessionErrorJob = scope.launch {
            createdSession.errors.collect { datError ->
                message = "DAT session error."
                error = datError.description
                emitState()
            }
        }
    }

    private fun canStartSession(): Boolean =
        mockDeviceReady &&
            deviceCount > 0 &&
            session == null &&
            !isCreatingSession &&
            !connectionDropped &&
            (sessionState == DeviceSessionState.IDLE || sessionState == DeviceSessionState.STOPPED)

    private fun createAndStartSession(promise: Promise? = null) {
        if (isCreatingSession) {
            promise?.resolve(false)
            return
        }

        isCreatingSession = true
        message = if (recoveryRequested) "Recreating the DAT session..." else "Starting DAT session..."
        error = null
        emitState()

        scope.launch {
            Wearables.createSession(AutoDeviceSelector()).fold(
                onSuccess = { createdSession ->
                    isCreatingSession = false
                    session = createdSession
                    observeSession(createdSession)
                    createdSession.start()
                    promise?.resolve(true)
                },
                onFailure = { datError, _ ->
                    isCreatingSession = false
                    recoveryRequested = false
                    sessionWanted = false
                    message = "Could not create a session."
                    error = datError.description
                    emitState()
                    promise?.reject("SESSION_CREATE_FAILED", datError.description)
                },
            )
        }
    }

    private fun restartAfterDropIfNeeded() {
        if (recoveryRequested &&
            sessionWanted &&
            !connectionDropped &&
            deviceCount > 0 &&
            session == null &&
            !isCreatingSession
        ) {
            createAndStartSession()
        }
    }

    private fun currentState(): WritableMap = Arguments.createMap().apply {
        putString("registrationState", registrationState.name)
        putInt("deviceCount", deviceCount)
        putString("sessionState", sessionState.name)
        putBoolean("mockDeviceReady", mockDeviceReady)
        putBoolean("isSettingUpMock", isSettingUpMock)
        putBoolean("canStartSession", canStartSession())
        putBoolean("canPauseSession", sessionState == DeviceSessionState.STARTED && !connectionDropped)
        putBoolean("canResumeSession", sessionState == DeviceSessionState.PAUSED && !connectionDropped)
        putBoolean(
            "canSimulateDisconnect",
            !connectionDropped &&
                (sessionState == DeviceSessionState.STARTED ||
                    sessionState == DeviceSessionState.PAUSED),
        )
        putBoolean("canRecoverConnection", connectionDropped)
        putBoolean(
            "canStopSession",
            sessionState == DeviceSessionState.STARTING ||
                sessionState == DeviceSessionState.STARTED ||
                sessionState == DeviceSessionState.PAUSED,
        )
        putString("message", message)
        error?.let { putString("error", it) }
    }

    private fun emitState() {
        if (listenerCount == 0) return

        context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(STATE_EVENT, currentState())
    }

    override fun invalidate() {
        session?.stop()
        mockDeviceKit.disable()
        scope.cancel()
        super.invalidate()
    }

    companion object {
        const val NAME = "DatModule"
        const val STATE_EVENT = "DatStateChanged"
    }
}
