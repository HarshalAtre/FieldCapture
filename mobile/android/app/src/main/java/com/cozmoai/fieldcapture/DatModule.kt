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
    private var message = "Set up the mock glasses to begin."
    private var error: String? = null
    private var listenerCount = 0

    private var session: DeviceSession? = null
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

        message = "Starting DAT session..."
        error = null
        emitState()

        scope.launch {
            Wearables.createSession(AutoDeviceSelector()).fold(
                onSuccess = { createdSession ->
                    session = createdSession
                    observeSession(createdSession)
                    createdSession.start()
                    promise.resolve(true)
                },
                onFailure = { datError, _ ->
                    message = "Could not create a session."
                    error = datError.description
                    emitState()
                    promise.reject("SESSION_CREATE_FAILED", datError.description)
                },
            )
        }
    }

    @ReactMethod
    fun stopSession(promise: Promise) {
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
                    DeviceSessionState.STARTED -> "DAT session started."
                    DeviceSessionState.PAUSED -> "DAT session paused."
                    DeviceSessionState.STOPPING -> "DAT session is stopping..."
                    DeviceSessionState.STOPPED -> "DAT session stopped."
                }

                if (state == DeviceSessionState.STOPPED && session === createdSession) {
                    session = null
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
            (sessionState == DeviceSessionState.IDLE || sessionState == DeviceSessionState.STOPPED)

    private fun currentState(): WritableMap = Arguments.createMap().apply {
        putString("registrationState", registrationState.name)
        putInt("deviceCount", deviceCount)
        putString("sessionState", sessionState.name)
        putBoolean("mockDeviceReady", mockDeviceReady)
        putBoolean("isSettingUpMock", isSettingUpMock)
        putBoolean("canStartSession", canStartSession())
        putBoolean(
            "canStopSession",
            sessionState == DeviceSessionState.STARTING ||
                sessionState == DeviceSessionState.STARTED,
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
