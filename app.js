/**
 * Music Box Voice Note Player
 * A web app that simulates a physical music box with handle-controlled playback
 */

// Polyfill for roundRect (older browsers)
if (!CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function(x, y, width, height, radius) {
        if (width < 2 * radius) radius = width / 2;
        if (height < 2 * radius) radius = height / 2;
        this.moveTo(x + radius, y);
        this.arcTo(x + width, y, x + width, y + height, radius);
        this.arcTo(x + width, y + height, x, y + height, radius);
        this.arcTo(x, y + height, x, y, radius);
        this.arcTo(x, y, x + width, y, radius);
        this.closePath();
    };
}

class MusicBox {
    constructor() {
        // Audio context and state
        this.audioContext = null;
        this.audioBuffer = null;
        this.sourceNode = null;
        this.isPlaying = false;
        this.playbackPosition = 0; // in seconds
        this.lastPlayTime = 0;

        // Recording state
        this.mediaRecorder = null;
        this.recordedChunks = [];
        this.recordingStartTime = null;
        this.recordingTimer = null;

        // Waveform data
        this.waveformData = [];

        // Handle interaction state
        this.isDragging = false;
        this.lastDragX = 0;
        this.lastDragY = 0;
        this.lastAngle = 0;
        this.handleCenterX = 0;
        this.handleCenterY = 0;
        this.lastDragTime = 0;
        this.dragVelocity = 0;
        this.playbackTimeout = null;

        // DOM elements
        this.setupScreen = document.getElementById('setup-screen');
        this.playerScreen = document.getElementById('player-screen');
        this.recordBtn = document.getElementById('record-btn');
        this.stopRecordBtn = document.getElementById('stop-record-btn');
        this.audioUpload = document.getElementById('audio-upload');
        this.imageUpload = document.getElementById('image-upload');
        this.recordingUI = document.getElementById('recording-ui');
        this.recordingTime = document.querySelector('.recording-time');
        this.backBtn = document.getElementById('back-btn');
        this.handle = document.getElementById('handle');
        this.waveformCanvas = document.getElementById('waveform-canvas');
        this.playhead = document.getElementById('playhead');
        this.imageOverlay = document.getElementById('image-overlay');
        this.inputOptions = document.querySelector('.input-options');

        this.init();
    }

    init() {
        this.bindEvents();
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
    }

    bindEvents() {
        // Recording
        this.recordBtn.addEventListener('click', () => this.startRecording());
        this.stopRecordBtn.addEventListener('click', () => this.stopRecording());

        // File uploads
        this.audioUpload.addEventListener('change', (e) => this.handleAudioUpload(e));
        this.imageUpload.addEventListener('change', (e) => this.handleImageUpload(e));

        // Navigation
        this.backBtn.addEventListener('click', () => this.resetToSetup());

        // Handle interaction - pointer events for both mouse and touch
        this.handle.addEventListener('pointerdown', (e) => this.handleDragStart(e));
        document.addEventListener('pointermove', (e) => this.handleDragMove(e));
        document.addEventListener('pointerup', () => this.handleDragEnd());
        document.addEventListener('pointercancel', () => this.handleDragEnd());

        // Prevent context menu on long press
        this.handle.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // ==================== Audio Recording ====================

    async startRecording() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    sampleRate: 44100
                }
            });

            this.recordedChunks = [];

            // Use webm for better browser support, will convert later
            const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
                ? 'audio/webm;codecs=opus'
                : 'audio/webm';

            this.mediaRecorder = new MediaRecorder(stream, { mimeType });

            this.mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) {
                    this.recordedChunks.push(e.data);
                }
            };

            this.mediaRecorder.onstop = () => {
                stream.getTracks().forEach(track => track.stop());
                this.processRecording();
            };

            this.mediaRecorder.start(100); // Collect data every 100ms
            this.recordingStartTime = Date.now();
            this.updateRecordingTime();

            // Show recording UI
            this.inputOptions.classList.add('hidden');
            this.recordingUI.classList.remove('hidden');

            // Auto-stop after 2 minutes
            setTimeout(() => {
                if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
                    this.stopRecording();
                }
            }, 120000);

        } catch (err) {
            console.error('Error accessing microphone:', err);
            alert('Could not access microphone. Please ensure you have granted permission.');
        }
    }

    updateRecordingTime() {
        if (!this.recordingStartTime) return;

        const elapsed = Math.floor((Date.now() - this.recordingStartTime) / 1000);
        const minutes = Math.floor(elapsed / 60);
        const seconds = elapsed % 60;
        this.recordingTime.textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;

        this.recordingTimer = requestAnimationFrame(() => this.updateRecordingTime());
    }

    stopRecording() {
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
            this.mediaRecorder.stop();
        }
        cancelAnimationFrame(this.recordingTimer);
        this.recordingStartTime = null;
    }

    async processRecording() {
        const blob = new Blob(this.recordedChunks, { type: 'audio/webm' });
        await this.loadAudioFromBlob(blob);
    }

    // ==================== Audio File Upload ====================

    async handleAudioUpload(event) {
        const file = event.target.files[0];
        if (!file) return;

        // Check file size (rough duration estimate: 1MB ≈ 1 minute for mp3)
        if (file.size > 20 * 1024 * 1024) { // 20MB limit
            alert('File too large. Please upload a smaller audio file.');
            return;
        }

        await this.loadAudioFromBlob(file);
    }

    // ==================== Audio Processing ====================

    async loadAudioFromBlob(blob) {
        try {
            // Initialize audio context if needed
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }

            // Resume context if suspended (required for some browsers)
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            const arrayBuffer = await blob.arrayBuffer();
            this.audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);

            // Check duration (max 2 minutes)
            if (this.audioBuffer.duration > 120) {
                alert('Audio is longer than 2 minutes. Only the first 2 minutes will be used.');
            }

            // Generate waveform data
            this.generateWaveformData();

            // Switch to player screen
            this.showPlayerScreen();

        } catch (err) {
            console.error('Error loading audio:', err);
            alert('Could not load audio file. Please try a different file.');
            this.resetToSetup();
        }
    }

    generateWaveformData() {
        if (!this.audioBuffer) return;

        const rawData = this.audioBuffer.getChannelData(0);
        const samples = 100; // Number of bars in waveform
        const blockSize = Math.floor(rawData.length / samples);
        this.waveformData = [];

        for (let i = 0; i < samples; i++) {
            let sum = 0;
            for (let j = 0; j < blockSize; j++) {
                sum += Math.abs(rawData[i * blockSize + j]);
            }
            this.waveformData.push(sum / blockSize);
        }

        // Normalize
        const max = Math.max(...this.waveformData);
        this.waveformData = this.waveformData.map(v => v / max);

        this.drawWaveform();
    }

    // ==================== Waveform Visualization ====================

    resizeCanvas() {
        const canvas = this.waveformCanvas;
        const rect = canvas.parentElement.getBoundingClientRect();
        canvas.width = rect.width * window.devicePixelRatio;
        canvas.height = rect.height * window.devicePixelRatio;
        canvas.style.width = rect.width + 'px';
        canvas.style.height = rect.height + 'px';

        if (this.waveformData.length > 0) {
            this.drawWaveform();
        }
    }

    drawWaveform() {
        const canvas = this.waveformCanvas;
        const ctx = canvas.getContext('2d');
        const dpr = window.devicePixelRatio;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (this.waveformData.length === 0) return;

        const padding = 20 * dpr;
        const barWidth = (canvas.width - padding * 2) / this.waveformData.length * 0.8;
        const barGap = (canvas.width - padding * 2) / this.waveformData.length * 0.2;
        const maxHeight = (canvas.height - padding * 2) * 0.8;
        const centerY = canvas.height / 2;

        // Calculate playback progress
        const progress = this.audioBuffer
            ? this.playbackPosition / Math.min(this.audioBuffer.duration, 120)
            : 0;

        ctx.fillStyle = 'rgba(80, 80, 80, 0.6)';

        this.waveformData.forEach((value, index) => {
            const x = padding + index * (barWidth + barGap);
            const height = value * maxHeight;

            // Color based on playback position
            const barProgress = index / this.waveformData.length;
            if (barProgress < progress) {
                ctx.fillStyle = 'rgba(255, 107, 107, 0.8)';
            } else {
                ctx.fillStyle = 'rgba(80, 80, 80, 0.6)';
            }

            // Draw bar (centered vertically)
            ctx.beginPath();
            ctx.roundRect(x, centerY - height / 2, barWidth, height, 2 * dpr);
            ctx.fill();
        });

        // Update playhead position
        this.playhead.style.left = `${progress * 100}%`;
    }

    // ==================== Handle Interaction ====================

    handleDragStart(event) {
        event.preventDefault();
        this.isDragging = true;
        this.lastDragX = event.clientX;
        this.lastDragY = event.clientY;
        this.lastDragTime = Date.now();
        this.handle.classList.add('rotating');
        this.handle.setPointerCapture(event.pointerId);

        // Store handle center for circular motion calculation
        const rect = this.handle.getBoundingClientRect();
        this.handleCenterX = rect.left + rect.width / 2;
        this.handleCenterY = rect.top + rect.height / 2;

        // Calculate initial angle from handle center
        this.lastAngle = Math.atan2(
            event.clientY - this.handleCenterY,
            event.clientX - this.handleCenterX
        );

        // Initialize audio context on first interaction (iOS requirement)
        if (this.audioContext && this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }

        // Clear any pending pause
        if (this.playbackTimeout) {
            clearTimeout(this.playbackTimeout);
            this.playbackTimeout = null;
        }
    }

    handleDragMove(event) {
        if (!this.isDragging) return;

        const currentX = event.clientX;
        const currentY = event.clientY;
        const deltaTime = Date.now() - this.lastDragTime;

        // Calculate angular movement (for circular rotation)
        const currentAngle = Math.atan2(
            currentY - this.handleCenterY,
            currentX - this.handleCenterX
        );
        let angleDelta = currentAngle - this.lastAngle;

        // Handle angle wrapping
        if (angleDelta > Math.PI) angleDelta -= 2 * Math.PI;
        if (angleDelta < -Math.PI) angleDelta += 2 * Math.PI;

        // Also consider horizontal movement for simple drag
        const deltaX = currentX - this.lastDragX;

        // Use the larger of horizontal drag or circular motion
        // This allows both interaction styles to work
        const horizontalContribution = deltaX * 0.5;
        const circularContribution = angleDelta * 50; // Scale up angle contribution

        let movement = Math.abs(horizontalContribution) > Math.abs(circularContribution)
            ? horizontalContribution
            : circularContribution;

        // Calculate velocity
        if (deltaTime > 0) {
            this.dragVelocity = movement / deltaTime;
        }

        // Only play if there's significant movement
        if (Math.abs(movement) > 1) {
            this.advancePlayback(movement);
            this.lastDragX = currentX;
            this.lastDragY = currentY;
            this.lastAngle = currentAngle;
            this.lastDragTime = Date.now();
        }
    }

    handleDragEnd() {
        if (!this.isDragging) return;

        this.isDragging = false;
        this.handle.classList.remove('rotating');

        // Pause audio immediately when handle stops
        this.pauseAudio();
    }

    advancePlayback(movement) {
        if (!this.audioBuffer) return;

        // Map movement to playback advancement
        // Positive movement = move forward, negative = move backward
        const sensitivity = 0.003; // Adjust for desired speed
        const maxDuration = Math.min(this.audioBuffer.duration, 120);
        const deltaTime = movement * sensitivity * maxDuration;

        // Update playback position
        this.playbackPosition = Math.max(0, Math.min(maxDuration, this.playbackPosition + deltaTime));

        // Start or continue playing audio only when moving forward
        if (movement > 0) {
            this.playAudio();
        } else {
            // Pause when moving backward
            this.pauseAudio();
        }

        // Redraw waveform with new position
        this.drawWaveform();
    }

    // ==================== Audio Playback ====================

    playAudio() {
        if (!this.audioContext || !this.audioBuffer) return;

        // Resume context if suspended
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }

        // If already playing at correct position, just continue
        if (this.isPlaying) return;

        // Stop any existing playback
        if (this.sourceNode) {
            this.sourceNode.stop();
            this.sourceNode = null;
        }

        // Create new source
        this.sourceNode = this.audioContext.createBufferSource();
        this.sourceNode.buffer = this.audioBuffer;
        this.sourceNode.connect(this.audioContext.destination);

        // Start from current position
        const maxDuration = Math.min(this.audioBuffer.duration, 120);
        this.sourceNode.start(0, this.playbackPosition);
        this.lastPlayTime = this.audioContext.currentTime;
        this.isPlaying = true;

        // Handle audio end
        this.sourceNode.onended = () => {
            if (this.playbackPosition >= maxDuration - 0.1) {
                this.playbackPosition = 0;
                this.isPlaying = false;
                this.drawWaveform();
            }
        };

        // Start position tracking
        this.trackPlaybackPosition();
    }

    pauseAudio() {
        if (!this.isPlaying) return;

        // Update position before stopping
        if (this.audioContext && this.lastPlayTime) {
            const elapsed = this.audioContext.currentTime - this.lastPlayTime;
            this.playbackPosition += elapsed;
        }

        if (this.sourceNode) {
            this.sourceNode.stop();
            this.sourceNode = null;
        }

        this.isPlaying = false;
        cancelAnimationFrame(this.positionTracker);
    }

    trackPlaybackPosition() {
        if (!this.isPlaying) return;

        // Update playback position based on actual audio context time
        const elapsed = this.audioContext.currentTime - this.lastPlayTime;
        const currentPosition = this.playbackPosition + elapsed;
        const maxDuration = Math.min(this.audioBuffer.duration, 120);

        // Update position display without modifying the actual position
        // (actual position is updated on pause)
        const displayPosition = Math.min(currentPosition, maxDuration);

        // Update playhead
        const progress = displayPosition / maxDuration;
        this.playhead.style.left = `${progress * 100}%`;

        // Continue tracking
        this.positionTracker = requestAnimationFrame(() => this.trackPlaybackPosition());
    }

    // ==================== Image Upload ====================

    handleImageUpload(event) {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            this.imageOverlay.style.backgroundImage = `url(${e.target.result})`;
        };
        reader.readAsDataURL(file);
    }

    // ==================== Screen Navigation ====================

    showPlayerScreen() {
        this.setupScreen.classList.remove('active');
        this.playerScreen.classList.add('active');

        // Reset recording UI state
        this.recordingUI.classList.add('hidden');
        this.inputOptions.classList.remove('hidden');
        this.recordingTime.textContent = '0:00';
    }

    resetToSetup() {
        // Stop any playback
        this.pauseAudio();

        // Reset state
        this.playbackPosition = 0;
        this.audioBuffer = null;
        this.waveformData = [];

        // Clear image overlay
        this.imageOverlay.style.backgroundImage = '';

        // Reset file inputs
        this.audioUpload.value = '';
        this.imageUpload.value = '';

        // Switch screens
        this.playerScreen.classList.remove('active');
        this.setupScreen.classList.add('active');

        // Clear canvas
        const ctx = this.waveformCanvas.getContext('2d');
        ctx.clearRect(0, 0, this.waveformCanvas.width, this.waveformCanvas.height);

        // Reset playhead
        this.playhead.style.left = '0';
    }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.musicBox = new MusicBox();
});
