package com.cozmoai.fieldcapture

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.meta.wearable.dat.camera.Camera
import com.meta.wearable.dat.camera.Stream
import com.meta.wearable.dat.camera.addCamera
import com.meta.wearable.dat.camera.types.PhotoData
import com.meta.wearable.dat.camera.types.StreamConfiguration
import com.meta.wearable.dat.camera.types.StreamState
import com.meta.wearable.dat.camera.types.VideoQuality
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.session.DeviceSession
import com.meta.wearable.dat.core.session.DeviceSessionState
import com.meta.wearable.dat.core.types.RegistrationState
import com.meta.wearable.dat.mockdevice.MockDeviceKit
import com.meta.wearable.dat.mockdevice.api.GlassesModel
import com.meta.wearable.dat.mockdevice.api.MockGlasses
import com.meta.wearable.dat.mockdevice.api.camera.CameraFacing
import com.meta.wearable.dat.mockdevice.api.speech.MockSpeechSource
import com.meta.wearable.dat.speech.Speech
import com.meta.wearable.dat.speech.addSpeech
import com.meta.wearable.dat.speech.types.SpeechState
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import android.util.Base64

class DatModule(
    private val context: ReactApplicationContext,
) : ReactContextBaseJavaModule(context), ActivityEventListener {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mockDeviceKit = MockDeviceKit.getInstance(context.applicationContext)
    private val textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    private val captureMutex = Mutex()
    private val connectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private var registrationState = RegistrationState.UNAVAILABLE
    private var deviceCount = 0
    private var sessionState = DeviceSessionState.IDLE
    private var streamState = StreamState.STOPPED
    private var speechState = SpeechState.STOPPED
    private var mockDeviceReady = false
    private var isSettingUpMock = false
    private var isCreatingSession = false
    private var connectionDropped = false
    private var sessionWanted = false
    private var recoveryRequested = false
    private var isCapturing = false
    private var captureCount = 0
    private var lastCaptureUri: String? = null
    private var lastTranscript = ""
    private var transcriptConfidence = -1f
    private var transcriptId = 0
    private var qualityStatus = "NOT_CHECKED"
    private var qualityMessage = "Capture a frame to run the quality check."
    private var brightnessScore = -1.0
    private var blurScore = -1.0
    private var framingScore = -1.0
    private var extractionStatus = "NOT_STARTED"
    private var ocrText = ""
    private var ocrLinesJson = "[]"
    private var ocrId = 0
    private var damageAnalysisStatus = "NOT_STARTED"
    private var damageType = ""
    private var damageTypeConfidence = 0.0
    private var damageRoughSize = ""
    private var damageSizeConfidence = 0.0
    private var damageAreaRatio = 0.0
    private var captureSource = "mock_phone_camera"
    private var selectedTestImageUri: String? = null
    private var previewUri: String? = null
    private var previewGuidance = "Waiting for the DAT camera stream."
    private var message = "Set up the mock glasses to begin."
    private var error: String? = null
    private var listenerCount = 0
    private var imagePickerPromise: Promise? = null
    private var networkConnected = hasValidatedInternet()

    private val networkCallback =
        object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = refreshNetworkState()

            override fun onCapabilitiesChanged(
                network: Network,
                networkCapabilities: NetworkCapabilities,
            ) = refreshNetworkState()

            override fun onLost(network: Network) = refreshNetworkState()
        }

    private var session: DeviceSession? = null
    private var mockGlasses: MockGlasses? = null
    private var camera: Camera? = null
    private var stream: Stream? = null
    private var speech: Speech? = null
    private var sessionStateJob: Job? = null
    private var sessionErrorJob: Job? = null
    private var streamStateJob: Job? = null
    private var streamErrorJob: Job? = null
    private var previewJob: Job? = null
    private var speechStateJob: Job? = null
    private var transcriptionJob: Job? = null
    private var speechErrorJob: Job? = null

    init {
        context.addActivityEventListener(this)
        connectivityManager.registerDefaultNetworkCallback(networkCallback)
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
    fun runEvaluationBatch(promise: Promise) {
        val directory = context.getExternalFilesDir(null)
        if (directory == null) {
            promise.reject("EVALUATION_STORAGE", "App evaluation storage is unavailable.")
            return
        }
        val files = directory.listFiles()
            ?.filter { it.isFile && it.extension.lowercase() in setOf("jpg", "jpeg", "png") }
            ?.sortedBy { it.name }
            .orEmpty()
        if (files.isEmpty()) {
            promise.reject(
                "EVALUATION_EMPTY",
                "No evaluation images were found in ${directory.absolutePath}.",
            )
            return
        }

        scope.launch {
            try {
                val results = JSONArray()
                for (file in files) {
                    val startedAt = System.currentTimeMillis()
                    val bitmap = withContext(Dispatchers.IO) {
                        BitmapFactory.decodeFile(file.absolutePath)
                    } ?: continue
                    val photo = PhotoData.Bitmap(bitmap)
                    val category = when {
                        file.name.startsWith("N") -> "nameplate"
                        file.name.startsWith("D") -> "damage"
                        file.name.startsWith("L") -> "low_light"
                        file.name.startsWith("B") -> "blur"
                        else -> "unknown"
                    }
                    val minimumBlur = if (category == "damage") {
                        MIN_DAMAGE_BLUR_SCORE
                    } else {
                        MIN_NAMEPLATE_BLUR_SCORE
                    }
                    val quality = analyzePhoto(photo, minimumBlur)
                    val item = JSONObject()
                        .put("fileName", file.name)
                        .put("category", category)
                        .put("qualityStatus", if (quality.issues.isEmpty()) "ACCEPTED" else "RETAKE")
                        .put("brightness", quality.brightness)
                        .put("blur", quality.blur)
                        .put("centerDetail", quality.framing)
                        .put("issues", JSONArray(quality.issues))

                    if (quality.issues.isEmpty() && category == "nameplate") {
                        val ocr = recognizeText(photo)
                        item.put("ocrText", ocr.text)
                        item.put("ocrLinesJson", ocr.linesJson)
                    }
                    if (quality.issues.isEmpty() && category == "damage") {
                        val damage = analyzeDamage(photo)
                        item.put("damageType", damage.type)
                        item.put("damageTypeConfidence", damage.typeConfidence)
                        item.put("damageRoughSize", damage.roughSize)
                        item.put("damageSizeConfidence", damage.sizeConfidence)
                        item.put("damageAreaRatio", damage.areaRatio)
                    }

                    item.put("latencyMs", System.currentTimeMillis() - startedAt)
                    results.put(item)
                    bitmap.recycle()
                }

                val report = JSONObject()
                    .put("generatedAt", java.time.Instant.now().toString())
                    .put("imageCount", results.length())
                    .put("results", results)
                withContext(Dispatchers.IO) {
                    File(context.getExternalFilesDir(null), "evaluation-results-raw.json")
                        .writeText(report.toString(2))
                }
                promise.resolve(report.toString())
            } catch (exception: Exception) {
                promise.reject("EVALUATION_FAILED", exception)
            }
        }
    }

    @ReactMethod
    fun saveEvaluationReport(reportJson: String, promise: Promise) {
        try {
            val file = File(context.getExternalFilesDir(null), "evaluation-results.json")
            file.writeText(reportJson)
            promise.resolve(file.absolutePath)
        } catch (exception: Exception) {
            promise.reject("EVALUATION_SAVE_FAILED", exception)
        }
    }

    @ReactMethod
    fun resetTestCase(promise: Promise) {
        captureCount = 0
        lastCaptureUri = null
        lastTranscript = ""
        transcriptConfidence = -1f
        qualityStatus = "NOT_CHECKED"
        qualityMessage = "Capture a frame to run the quality check."
        brightnessScore = -1.0
        blurScore = -1.0
        framingScore = -1.0
        extractionStatus = "NOT_STARTED"
        ocrText = ""
        ocrLinesJson = "[]"
        damageAnalysisStatus = "NOT_STARTED"
        damageType = ""
        damageTypeConfidence = 0.0
        damageRoughSize = ""
        damageSizeConfidence = 0.0
        damageAreaRatio = 0.0
        captureSource = "mock_phone_camera"
        selectedTestImageUri = null
        message = "Test case reset. Choose a capture source."
        error = null
        emitState()
        promise.resolve(currentState())
    }

    @ReactMethod
    fun selectMockCapturedImage(promise: Promise) {
        val glasses = mockGlasses
        val activity = context.currentActivity
        if (glasses == null || !mockDeviceReady) {
            promise.reject("MOCK_NOT_READY", "Set up the mock glasses before selecting a test image.")
            return
        }
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "The Android image picker is unavailable.")
            return
        }
        if (imagePickerPromise != null) {
            promise.reject("PICKER_ACTIVE", "The image picker is already open.")
            return
        }

        imagePickerPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        activity.startActivityForResult(intent, TEST_IMAGE_REQUEST_CODE)
    }

    override fun onActivityResult(
        activity: Activity,
        requestCode: Int,
        resultCode: Int,
        data: Intent?,
    ) {
        if (requestCode != TEST_IMAGE_REQUEST_CODE) return
        val promise = imagePickerPromise ?: return
        imagePickerPromise = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            promise.reject("IMAGE_NOT_SELECTED", "No test image was selected.")
            return
        }

        try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
            selectedTestImageUri = uri.toString()
            captureSource = "imported_test_image"
            message = "Imported test image is ready for the accessible evaluation path."
            error = null
            emitState()
            promise.resolve(uri.toString())
        } catch (exception: Exception) {
            promise.reject("IMAGE_SETUP_FAILED", exception)
        }
    }

    override fun onNewIntent(intent: Intent) = Unit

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
                    glasses.services.camera.setCameraFeed(CameraFacing.BACK)
                    glasses.services.speech.setTranscriptionSource(MockSpeechSource.LIVE_DEVICE_ASR)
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
        if (glasses == null || streamState != StreamState.STREAMING) {
            promise.reject("CAMERA_NOT_STREAMING", "The camera must be streaming before pausing.")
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
        if (glasses == null || streamState != StreamState.PAUSED || connectionDropped) {
            promise.reject("CAMERA_NOT_PAUSED", "The camera stream is not ready to resume.")
            return
        }

        message = "Sending the mock resume gesture..."
        error = null
        emitState()
        glasses.services.captouch.tap()
        promise.resolve(true)
    }

    @ReactMethod
    fun captureFrame(captureType: String, promise: Promise) {
        val activeStream = stream
        if (activeStream == null || streamState != StreamState.STREAMING || isCapturing) {
            promise.reject("CAMERA_NOT_READY", "Wait for the camera stream before capturing.")
            return
        }

        isCapturing = true
        qualityStatus = "CHECKING"
        qualityMessage = "Checking brightness, blur, and framing..."
        if (captureType == "damage") {
            damageAnalysisStatus = "WAITING_FOR_QUALITY"
        }
        message = if (captureSource == "imported_test_image") {
            "Loading the selected imported test image..."
        } else {
            "Capturing a frame from the mock glasses..."
        }
        error = null
        emitState()

        scope.launch {
            if (captureSource == "imported_test_image") {
                val photo = loadImportedPhoto()
                if (photo == null) {
                    isCapturing = false
                    qualityStatus = "ERROR"
                    qualityMessage = "The imported image could not be opened."
                    message = qualityMessage
                    emitState()
                    promise.reject("IMPORTED_IMAGE_FAILED", qualityMessage)
                } else {
                    processPhoto(photo, captureType, promise)
                }
                return@launch
            }

            captureMutex.withLock { activeStream.capturePhoto() }.fold(
                onSuccess = { photo ->
                    scope.launch { processPhoto(photo, captureType, promise) }
                },
                onFailure = { captureError, _ ->
                    isCapturing = false
                    qualityStatus = "ERROR"
                    qualityMessage = "No frame was available for the quality check."
                    message = "Camera capture failed."
                    error = captureError.description
                    emitState()
                    promise.reject("CAPTURE_FAILED", captureError.description)
                },
            )
        }
    }

    private suspend fun loadImportedPhoto(): PhotoData.Bitmap? = withContext(Dispatchers.IO) {
        val uri = selectedTestImageUri?.let(Uri::parse) ?: return@withContext null
        context.contentResolver.openInputStream(uri)?.use { input ->
            BitmapFactory.decodeStream(input)?.let { bitmap -> PhotoData.Bitmap(bitmap) }
        }
    }

    private suspend fun processPhoto(photo: PhotoData, captureType: String, promise: Promise) {
        try {
            val minimumBlur = if (captureType == "damage") {
                MIN_DAMAGE_BLUR_SCORE
            } else {
                MIN_NAMEPLATE_BLUR_SCORE
            }
            val quality = analyzePhoto(photo, minimumBlur)
            val file = savePhoto(photo)
            lastCaptureUri = Uri.fromFile(file).toString()
            captureCount += 1
            isCapturing = false
            brightnessScore = quality.brightness
            blurScore = quality.blur
            framingScore = quality.framing
            qualityStatus = if (quality.issues.isEmpty()) "ACCEPTED" else "RETAKE"
            if (captureType == "damage") {
                damageAnalysisStatus = if (quality.issues.isEmpty()) {
                    "RUNNING"
                } else {
                    "WAITING_FOR_RETAKE"
                }
            }
            qualityMessage = if (quality.issues.isEmpty()) {
                "Frame quality accepted."
            } else {
                "Retake: ${quality.issues.joinToString(", ")}."
            }
            message = qualityMessage
            emitState()

            if (captureType == "nameplate") {
                if (quality.issues.isEmpty()) {
                    extractionStatus = "RUNNING"
                    message = "Reading nameplate text on-device..."
                    emitState()
                    val ocr = recognizeText(photo)
                    ocrText = ocr.text
                    ocrLinesJson = ocr.linesJson
                    ocrId += 1
                    extractionStatus = if (ocrText.isBlank()) "NO_TEXT" else "DONE"
                    message = if (ocrText.isBlank()) {
                        "No nameplate text found. Try a closer retake."
                    } else {
                        "Nameplate text extracted."
                    }
                    emitState()
                } else {
                    extractionStatus = "WAITING_FOR_RETAKE"
                }
            } else if (captureType == "damage" && quality.issues.isEmpty()) {
                message = "Analyzing visible damage on-device..."
                emitState()
                val damage = analyzeDamage(photo)
                damageType = damage.type
                damageTypeConfidence = damage.typeConfidence
                damageRoughSize = damage.roughSize
                damageSizeConfidence = damage.sizeConfidence
                damageAreaRatio = damage.areaRatio
                damageAnalysisStatus = "DONE"
                message = "Damage fields extracted. Review the low-confidence estimate."
                emitState()
            }
            promise.resolve(lastCaptureUri)
        } catch (exception: Exception) {
            isCapturing = false
            qualityStatus = "ERROR"
            qualityMessage = "Quality check failed."
            message = "Could not save the captured frame."
            error = exception.message
            emitState()
            promise.reject("CAPTURE_SAVE_FAILED", exception)
        }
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
        scope.launch {
            delay(500)
            session?.let {
                startCameraIfNeeded(it)
                startSpeechIfNeeded(it)
            }
        }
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
                        startCameraIfNeeded(createdSession)
                        startSpeechIfNeeded(createdSession)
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
                    clearCameraState()
                    clearSpeechState()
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

    private fun startCameraIfNeeded(activeSession: DeviceSession) {
        if (camera != null || sessionState != DeviceSessionState.STARTED || connectionDropped) return

        message = "Starting the phone camera through Mock Device Kit..."
        emitState()
        activeSession
            .addCamera(
                StreamConfiguration(
                    videoQuality = VideoQuality.MEDIUM,
                    frameRate = 7,
                ),
            )
            .fold(
                onSuccess = { addedCamera ->
                    camera = addedCamera
                    stream = addedCamera.stream
                    observeStream(addedCamera.stream)
                    addedCamera.stream.start().fold(
                        onSuccess = { Unit },
                        onFailure = { streamError, _ ->
                            message = "Could not start the camera stream."
                            error = streamError.description
                            emitState()
                        },
                    )
                },
                onFailure = { sessionError, _ ->
                    message = "Could not add the DAT camera."
                    error = sessionError.description
                    emitState()
                },
            )
    }

    private fun observeStream(activeStream: Stream) {
        streamStateJob?.cancel()
        streamErrorJob?.cancel()

        streamStateJob = scope.launch {
            activeStream.state.collect { state ->
                streamState = state
                message = when (state) {
                    StreamState.STARTING -> "Camera stream is starting..."
                    StreamState.STARTED -> "Camera connected. Waiting for frames..."
                    StreamState.STREAMING -> {
                        startAlignmentPreview(activeStream)
                        "Phone camera is streaming through the mock glasses."
                    }
                    StreamState.PAUSED -> "Camera stream paused."
                    StreamState.STOPPING -> "Camera stream is stopping..."
                    StreamState.STOPPED -> "Camera stream stopped."
                    StreamState.CLOSED -> "Camera stream closed."
                }
                if (state != StreamState.STREAMING) {
                    previewJob?.cancel()
                    previewJob = null
                }
                emitState()
            }
        }

        streamErrorJob = scope.launch {
            activeStream.errorStream.collect { streamError ->
                message = "Camera stream error."
                error = streamError.description
                emitState()
            }
        }
    }

    private fun startSpeechIfNeeded(activeSession: DeviceSession) {
        if (speech != null || sessionState != DeviceSessionState.STARTED || connectionDropped) return

        activeSession.addSpeech().fold(
            onSuccess = { addedSpeech ->
                speech = addedSpeech
                observeSpeech(addedSpeech)
                addedSpeech.start().fold(
                    onSuccess = { Unit },
                    onFailure = { speechError, _ ->
                        message = "Could not start voice recognition."
                        error = speechError.description
                        emitState()
                    },
                )
            },
            onFailure = { sessionError, _ ->
                message = "Could not add DAT speech."
                error = sessionError.description
                emitState()
            },
        )
    }

    private fun observeSpeech(activeSpeech: Speech) {
        speechStateJob?.cancel()
        transcriptionJob?.cancel()
        speechErrorJob?.cancel()

        speechStateJob = scope.launch {
            activeSpeech.state.collect { state ->
                speechState = state
                if (state == SpeechState.STARTED) {
                    message = "Listening for a FieldCapture command..."
                }
                emitState()
            }
        }

        transcriptionJob = scope.launch {
            activeSpeech.transcriptions.collect { result ->
                result ?: return@collect
                if (result.isFinal && result.text.isNotBlank()) {
                    lastTranscript = result.text.trim()
                    transcriptConfidence = result.confidence
                    transcriptId += 1
                    message = "Heard: $lastTranscript"
                    error = null
                    emitState()
                }
            }
        }

        speechErrorJob = scope.launch {
            activeSpeech.errors.collect { speechError ->
                speechError ?: return@collect
                message = "Voice recognition error."
                error = speechError.description
                emitState()
            }
        }
    }

    private suspend fun savePhoto(photo: PhotoData): File = withContext(Dispatchers.IO) {
        val directory = File(context.filesDir, "captures").apply { mkdirs() }
        val baseName = "capture-${System.currentTimeMillis()}"

        when (photo) {
            is PhotoData.Bitmap -> {
                val file = File(directory, "$baseName.jpg")
                file.outputStream().use { output ->
                    check(photo.bitmap.compress(Bitmap.CompressFormat.JPEG, 90, output)) {
                        "JPEG compression failed."
                    }
                }
                file
            }
            is PhotoData.HEIC -> {
                val file = File(directory, "$baseName.heic")
                file.outputStream().channel.use { channel ->
                    val buffer = photo.data.duplicate().apply { rewind() }
                    while (buffer.hasRemaining()) channel.write(buffer)
                }
                file
            }
        }
    }

    private suspend fun analyzePhoto(
        photo: PhotoData,
        minimumBlur: Double = MIN_NAMEPLATE_BLUR_SCORE,
    ): QualityResult = withContext(Dispatchers.Default) {
        val source = when (photo) {
            is PhotoData.Bitmap -> photo.bitmap
            is PhotoData.HEIC -> {
                val buffer = photo.data.duplicate().apply { rewind() }
                val bytes = ByteArray(buffer.remaining())
                buffer.get(bytes)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
        } ?: return@withContext QualityResult(
            brightness = -1.0,
            blur = -1.0,
            framing = -1.0,
            issues = listOf("quality analysis unavailable"),
        )

        val largestSide = max(source.width, source.height).coerceAtLeast(1)
        val scale = (QUALITY_SAMPLE_SIZE.toFloat() / largestSide).coerceAtMost(1f)
        val width = (source.width * scale).toInt().coerceAtLeast(3)
        val height = (source.height * scale).toInt().coerceAtLeast(3)
        val sample = Bitmap.createScaledBitmap(source, width, height, true)
        val pixels = IntArray(width * height)
        sample.getPixels(pixels, 0, width, 0, 0, width, height)
        if (sample !== source) sample.recycle()

        val gray = IntArray(pixels.size)
        var brightnessTotal = 0L
        for (index in pixels.indices) {
            val pixel = pixels[index]
            val value =
                (77 * ((pixel shr 16) and 0xff) +
                    150 * ((pixel shr 8) and 0xff) +
                    29 * (pixel and 0xff)) shr 8
            gray[index] = value
            brightnessTotal += value
        }

        val brightness = brightnessTotal.toDouble() / gray.size
        var laplacianTotal = 0.0
        var laplacianSquaredTotal = 0.0
        var gradientTotal = 0.0
        var centerGradientTotal = 0.0
        var sampleCount = 0

        for (y in 1 until height - 1) {
            for (x in 1 until width - 1) {
                val index = y * width + x
                val laplacian =
                    4 * gray[index] -
                        gray[index - 1] -
                        gray[index + 1] -
                        gray[index - width] -
                        gray[index + width]
                laplacianTotal += laplacian
                laplacianSquaredTotal += laplacian.toDouble() * laplacian

                val gradient =
                    abs(gray[index + 1] - gray[index - 1]) +
                        abs(gray[index + width] - gray[index - width])
                gradientTotal += gradient
                if (x in width / 4..(width * 3) / 4 &&
                    y in height / 4..(height * 3) / 4
                ) {
                    centerGradientTotal += gradient
                }
                sampleCount += 1
            }
        }

        val laplacianMean = laplacianTotal / sampleCount
        val blur = laplacianSquaredTotal / sampleCount - laplacianMean * laplacianMean
        val framing = if (gradientTotal == 0.0) 0.0 else centerGradientTotal / gradientTotal
        val issues = buildList {
            if (brightness < MIN_BRIGHTNESS) add("too dark")
            if (blur < minimumBlur) add("too blurry")
            if (framing < MIN_CENTER_DETAIL_RATIO) add("subject is outside the center")
        }

        QualityResult(brightness, blur, framing, issues)
    }

    private suspend fun recognizeText(photo: PhotoData): OcrResult = withContext(Dispatchers.IO) {
        val bitmap = when (photo) {
            is PhotoData.Bitmap -> photo.bitmap
            is PhotoData.HEIC -> {
                val buffer = photo.data.duplicate().apply { rewind() }
                val bytes = ByteArray(buffer.remaining())
                buffer.get(bytes)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
        } ?: return@withContext OcrResult("", "[]")

        val result = Tasks.await(textRecognizer.process(InputImage.fromBitmap(bitmap, 0)))
        val lines = JSONArray()
        result.textBlocks.flatMap { it.lines }.forEach { line ->
            val box = line.boundingBox ?: return@forEach
            lines.put(
                JSONObject()
                    .put("text", line.text)
                    .put("left", box.left)
                    .put("top", box.top)
                    .put("right", box.right)
                    .put("bottom", box.bottom),
            )
        }
        OcrResult(result.text.trim(), lines.toString())
    }

    private suspend fun analyzeDamage(photo: PhotoData): DamageResult = withContext(Dispatchers.Default) {
        val source = when (photo) {
            is PhotoData.Bitmap -> photo.bitmap
            is PhotoData.HEIC -> {
                val buffer = photo.data.duplicate().apply { rewind() }
                val bytes = ByteArray(buffer.remaining())
                buffer.get(bytes)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
        } ?: return@withContext DamageResult(
            type = "analysis unavailable",
            typeConfidence = 0.0,
            roughSize = "not estimated",
            sizeConfidence = 0.0,
            areaRatio = 0.0,
        )

        val largestSide = max(source.width, source.height).coerceAtLeast(1)
        val scale = (DAMAGE_SAMPLE_SIZE.toFloat() / largestSide).coerceAtMost(1f)
        val width = (source.width * scale).toInt().coerceAtLeast(10)
        val height = (source.height * scale).toInt().coerceAtLeast(10)
        val sample = Bitmap.createScaledBitmap(source, width, height, true)
        val pixels = IntArray(width * height)
        sample.getPixels(pixels, 0, width, 0, 0, width, height)
        if (sample !== source) sample.recycle()

        val borderX = (width * 0.15).toInt().coerceAtLeast(1)
        val borderY = (height * 0.15).toInt().coerceAtLeast(1)
        var borderRed = 0L
        var borderGreen = 0L
        var borderBlue = 0L
        var borderCount = 0

        for (y in 0 until height) {
            for (x in 0 until width) {
                if (x < borderX || x >= width - borderX || y < borderY || y >= height - borderY) {
                    val pixel = pixels[y * width + x]
                    borderRed += (pixel shr 16) and 0xff
                    borderGreen += (pixel shr 8) and 0xff
                    borderBlue += pixel and 0xff
                    borderCount += 1
                }
            }
        }

        val baseRed = borderRed.toDouble() / borderCount
        val baseGreen = borderGreen.toDouble() / borderCount
        val baseBlue = borderBlue.toDouble() / borderCount
        val baseBrightness = (baseRed + baseGreen + baseBlue) / 3.0
        var inspected = 0
        var different = 0
        var darkDifferent = 0
        var greenDifferent = 0

        for (y in borderY until height - borderY) {
            for (x in borderX until width - borderX) {
                val pixel = pixels[y * width + x]
                val red = (pixel shr 16) and 0xff
                val green = (pixel shr 8) and 0xff
                val blue = pixel and 0xff
                val redDelta = red - baseRed
                val greenDelta = green - baseGreen
                val blueDelta = blue - baseBlue
                val colorDistance =
                    redDelta * redDelta + greenDelta * greenDelta + blueDelta * blueDelta
                inspected += 1
                if (colorDistance > DAMAGE_COLOR_DISTANCE_SQUARED) {
                    different += 1
                    val brightness = (red + green + blue) / 3.0
                    if (brightness < baseBrightness - 25.0) darkDifferent += 1
                    if (green > red * 1.08 && green > blue * 1.05 && brightness < 150.0) {
                        greenDifferent += 1
                    }
                }
            }
        }

        val areaRatio = if (inspected == 0) 0.0 else different.toDouble() / inspected
        val darkRatio = if (different == 0) 0.0 else darkDifferent.toDouble() / different
        val greenRatio = if (different == 0) 0.0 else greenDifferent.toDouble() / different
        val type = when {
            areaRatio < 0.03 -> "no clear visible damage"
            greenRatio > 0.20 -> "possible mold or green discoloration"
            darkRatio > 0.45 -> "possible water staining or dark discoloration"
            else -> "visible surface discoloration"
        }
        val typeConfidence = when {
            areaRatio < 0.03 -> 0.35
            greenRatio > 0.20 -> 0.55
            darkRatio > 0.45 -> 0.58
            else -> 0.48
        }
        val roughSize = when {
            areaRatio < 0.03 -> "not estimated"
            areaRatio < 0.10 -> "small (~${(areaRatio * 100).toInt()}% of frame)"
            areaRatio < 0.30 -> "medium (~${(areaRatio * 100).toInt()}% of frame)"
            else -> "large (~${(areaRatio * 100).toInt()}% of frame)"
        }
        val sizeConfidence = if (areaRatio < 0.03) 0.0 else 0.45
        DamageResult(type, typeConfidence, roughSize, sizeConfidence, areaRatio)
    }

    private fun startAlignmentPreview(activeStream: Stream) {
        if (previewJob?.isActive == true) return

        previewJob = scope.launch {
            while (true) {
                delay(PREVIEW_INTERVAL_MS)
                if (isCapturing || streamState != StreamState.STREAMING) continue

                var previewPhoto: PhotoData? = null
                captureMutex.withLock {
                    if (!isCapturing) {
                        activeStream.capturePhoto().fold(
                            onSuccess = { previewPhoto = it },
                            onFailure = { _, _ -> Unit },
                        )
                    }
                }

                val photo = previewPhoto ?: continue
                val quality = analyzePhoto(photo)
                val encoded = encodePreview(photo) ?: continue
                previewUri = encoded
                previewGuidance = if (quality.issues.isEmpty()) {
                    "Ready to capture."
                } else {
                    "Adjust before capture: ${quality.issues.joinToString(", ")}."
                }
                emitState()
            }
        }
    }

    private suspend fun encodePreview(photo: PhotoData): String? = withContext(Dispatchers.Default) {
        val source = when (photo) {
            is PhotoData.Bitmap -> photo.bitmap
            is PhotoData.HEIC -> {
                val buffer = photo.data.duplicate().apply { rewind() }
                val bytes = ByteArray(buffer.remaining())
                buffer.get(bytes)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
        } ?: return@withContext null

        val largestSide = max(source.width, source.height).coerceAtLeast(1)
        val scale = (PREVIEW_MAX_SIDE.toFloat() / largestSide).coerceAtMost(1f)
        val width = (source.width * scale).toInt().coerceAtLeast(1)
        val height = (source.height * scale).toInt().coerceAtLeast(1)
        val scaled = Bitmap.createScaledBitmap(source, width, height, true)
        val output = ByteArrayOutputStream()
        if (!scaled.compress(Bitmap.CompressFormat.JPEG, 60, output)) {
            if (scaled !== source) scaled.recycle()
            return@withContext null
        }
        if (scaled !== source) scaled.recycle()
        "data:image/jpeg;base64,${Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)}"
    }

    private fun clearCameraState() {
        streamStateJob?.cancel()
        streamErrorJob?.cancel()
        previewJob?.cancel()
        previewJob = null
        camera = null
        stream = null
        streamState = StreamState.STOPPED
        isCapturing = false
        previewUri = null
        previewGuidance = "Waiting for the DAT camera stream."
    }

    private fun clearSpeechState() {
        speechStateJob?.cancel()
        transcriptionJob?.cancel()
        speechErrorJob?.cancel()
        speech = null
        speechState = SpeechState.STOPPED
    }

    private fun hasValidatedInternet(): Boolean {
        val network = connectivityManager.activeNetwork ?: return false
        val capabilities = connectivityManager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun refreshNetworkState() {
        scope.launch {
            val connected = hasValidatedInternet()
            if (networkConnected != connected) {
                networkConnected = connected
                emitState()
            }
        }
    }

    private fun currentState(): WritableMap = Arguments.createMap().apply {
        putString("registrationState", registrationState.name)
        putInt("deviceCount", deviceCount)
        putString("sessionState", sessionState.name)
        putString("streamState", streamState.name)
        putString("speechState", speechState.name)
        putBoolean("networkConnected", networkConnected)
        putBoolean("mockDeviceReady", mockDeviceReady)
        putBoolean("isSettingUpMock", isSettingUpMock)
        putBoolean("canStartSession", canStartSession())
        putBoolean("canPauseSession", streamState == StreamState.STREAMING && !connectionDropped)
        putBoolean("canResumeSession", streamState == StreamState.PAUSED && !connectionDropped)
        putBoolean("canCapture", streamState == StreamState.STREAMING && !isCapturing)
        putBoolean("isCapturing", isCapturing)
        putInt("captureCount", captureCount)
        lastCaptureUri?.let { putString("lastCaptureUri", it) }
        putString("lastTranscript", lastTranscript)
        putDouble("transcriptConfidence", transcriptConfidence.toDouble())
        putInt("transcriptId", transcriptId)
        putString("qualityStatus", qualityStatus)
        putString("qualityMessage", qualityMessage)
        putDouble("brightnessScore", brightnessScore)
        putDouble("blurScore", blurScore)
        putDouble("framingScore", framingScore)
        putString("extractionStatus", extractionStatus)
        putString("ocrText", ocrText)
        putString("ocrLinesJson", ocrLinesJson)
        putInt("ocrId", ocrId)
        putString("damageAnalysisStatus", damageAnalysisStatus)
        putString("damageType", damageType)
        putDouble("damageTypeConfidence", damageTypeConfidence)
        putString("damageRoughSize", damageRoughSize)
        putDouble("damageSizeConfidence", damageSizeConfidence)
        putDouble("damageAreaRatio", damageAreaRatio)
        putString("captureSource", captureSource)
        selectedTestImageUri?.let { putString("selectedTestImageUri", it) }
        previewUri?.let { putString("previewUri", it) }
        putString("previewGuidance", previewGuidance)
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
        context.removeActivityEventListener(this)
        connectivityManager.unregisterNetworkCallback(networkCallback)
        speech?.stop()
        camera?.stop()
        session?.stop()
        mockDeviceKit.disable()
        textRecognizer.close()
        scope.cancel()
        super.invalidate()
    }

    companion object {
        const val NAME = "DatModule"
        const val STATE_EVENT = "DatStateChanged"
        private const val QUALITY_SAMPLE_SIZE = 160
        private const val MIN_BRIGHTNESS = 45.0
        private const val MIN_NAMEPLATE_BLUR_SCORE = 650.0
        private const val MIN_DAMAGE_BLUR_SCORE = 120.0
        private const val MIN_CENTER_DETAIL_RATIO = 0.18
        private const val PREVIEW_INTERVAL_MS = 1200L
        private const val PREVIEW_MAX_SIDE = 360
        private const val DAMAGE_SAMPLE_SIZE = 160
        private const val DAMAGE_COLOR_DISTANCE_SQUARED = 2500.0
        private const val TEST_IMAGE_REQUEST_CODE = 4107
    }

    private data class QualityResult(
        val brightness: Double,
        val blur: Double,
        val framing: Double,
        val issues: List<String>,
    )

    private data class OcrResult(
        val text: String,
        val linesJson: String,
    )

    private data class DamageResult(
        val type: String,
        val typeConfidence: Double,
        val roughSize: String,
        val sizeConfidence: Double,
        val areaRatio: Double,
    )
}
