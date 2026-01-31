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
        this.handleRotation = 0;
        this.movementTimeout = null;
        this.autoPlay = false;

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
        this.playPauseBtn = document.getElementById('play-pause-btn');
        this.loadingOverlay = document.getElementById('loading-overlay');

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

        // Play/pause button (accessibility)
        if (this.playPauseBtn) {
            this.playPauseBtn.addEventListener('click', () => this.togglePlayPause());
        }
    }

    // ==================== Loading State ====================

    showLoading() {
        if (this.loadingOverlay) {
            this.loadingOverlay.classList.remove('hidden');
        }
    }

    hideLoading() {
        if (this.loadingOverlay) {
            this.loadingOverlay.classList.add('hidden');
        }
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

        // Check file size (rough duration estimate: 1MB ~ 1 minute for mp3)
        if (file.size > 20 * 1024 * 1024) { // 20MB limit
            alert('File too large. Please upload a smaller audio file.');
            return;
        }

        await this.loadAudioFromBlob(file);
    }

    // ==================== Audio Processing ====================

    async loadAudioFromBlob(blob) {
        try {
            this.showLoading();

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

            this.hideLoading();

            // Switch to player screen
            this.showPlayerScreen();

        } catch (err) {
            console.error('Error loading audio:', err);
            this.hideLoading();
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
        if (max > 0) {
            this.waveformData = this.waveformData.map(v => v / max);
        }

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

    getMaxDuration() {
        return this.audioBuffer ? Math.min(this.audioBuffer.duration, 120) : 0;
    }

    getCurrentPosition() {
        if (!this.audioBuffer) return 0;
        const maxDuration = this.getMaxDuration();

        if (this.isPlaying && this.audioContext) {
            const elapsed = this.audioContext.currentTime - this.lastPlayTime;
            return Math.min(this.playbackPosition + elapsed, maxDuration);
        }

        return Math.min(this.playbackPosition, maxDuration);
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

        // Calculate playback progress from actual current position
        const currentPos = this.getCurrentPosition();
        const maxDuration = this.getMaxDuration();
        const progress = maxDuration > 0 ? currentPos / maxDuration : 0;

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

        // Clear any pending movement timeout
        if (this.movementTimeout) {
            clearTimeout(this.movementTimeout);
            this.movementTimeout = null;
        }
    }

    handleDragMove(event) {
        if (!this.isDragging) return;

        const currentX = event.clientX;
        const currentY = event.clientY;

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

        // Only act on significant movement
        if (Math.abs(movement) > 1) {
            // Update handle visual rotation
            this.handleRotation += movement * 2;
            const knob = this.handle.querySelector('.handle-knob');
            knob.style.transform = `translateX(-50%) rotate(${this.handleRotation}deg)`;

            // Forward movement starts/continues playback
            if (movement > 0 && !this.isPlaying) {
                this.playAudio();
            } else if (movement < 0 && this.isPlaying) {
                // Backward movement pauses
                this.pauseAudio();
            }

            this.lastDragX = currentX;
            this.lastDragY = currentY;
            this.lastAngle = currentAngle;
            this.lastDragTime = Date.now();

            // Reset movement timeout - pause if no movement for 150ms
            if (this.movementTimeout) {
                clearTimeout(this.movementTimeout);
            }
            this.movementTimeout = setTimeout(() => {
                if (this.isDragging && this.isPlaying && !this.autoPlay) {
                    this.pauseAudio();
                }
            }, 150);
        }
    }

    handleDragEnd() {
        if (!this.isDragging) return;

        this.isDragging = false;
        this.handle.classList.remove('rotating');

        // Clear movement timeout
        if (this.movementTimeout) {
            clearTimeout(this.movementTimeout);
            this.movementTimeout = null;
        }

        // Pause audio when handle is released (unless autoplay is on)
        if (!this.autoPlay) {
            this.pauseAudio();
        }
    }

    // ==================== Audio Playback ====================

    playAudio() {
        if (!this.audioContext || !this.audioBuffer) return;

        // Resume context if suspended
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }

        // If already playing, just continue
        if (this.isPlaying) return;

        // Stop any existing playback
        if (this.sourceNode) {
            try { this.sourceNode.stop(); } catch (e) { /* already stopped */ }
            this.sourceNode = null;
        }

        const maxDuration = this.getMaxDuration();

        // Reset to start if at end
        if (this.playbackPosition >= maxDuration - 0.05) {
            this.playbackPosition = 0;
        }

        // Create new source
        this.sourceNode = this.audioContext.createBufferSource();
        this.sourceNode.buffer = this.audioBuffer;
        this.sourceNode.connect(this.audioContext.destination);

        // Start from current position, limited to max duration
        this.sourceNode.start(0, this.playbackPosition, maxDuration - this.playbackPosition);
        this.lastPlayTime = this.audioContext.currentTime;
        this.isPlaying = true;

        this.updatePlayPauseButton();

        // Handle audio end
        this.sourceNode.onended = () => {
            if (!this.isPlaying) return; // Already stopped manually
            const currentPos = this.getCurrentPosition();
            if (currentPos >= maxDuration - 0.1) {
                this.playbackPosition = 0;
                this.isPlaying = false;
                this.autoPlay = false;
                this.updatePlayPauseButton();
                this.drawWaveform();
            }
        };

        // Start position tracking animation loop
        this.trackPlaybackPosition();
    }

    pauseAudio() {
        if (!this.isPlaying) return;

        // Save actual position from audio context before stopping
        this.playbackPosition = this.getCurrentPosition();

        if (this.sourceNode) {
            try { this.sourceNode.stop(); } catch (e) { /* already stopped */ }
            this.sourceNode = null;
        }

        this.isPlaying = false;
        cancelAnimationFrame(this.positionTracker);

        this.updatePlayPauseButton();

        // Final draw at paused position
        this.drawWaveform();
    }

    togglePlayPause() {
        if (this.isPlaying) {
            this.autoPlay = false;
            this.pauseAudio();
        } else {
            this.autoPlay = true;
            // Initialize audio context on interaction (iOS)
            if (this.audioContext && this.audioContext.state === 'suspended') {
                this.audioContext.resume();
            }
            this.playAudio();
        }
    }

    updatePlayPauseButton() {
        if (!this.playPauseBtn) return;
        this.playPauseBtn.textContent = this.isPlaying ? '\u23F8' : '\u25B6';
        this.playPauseBtn.setAttribute('aria-label', this.isPlaying ? 'Pause' : 'Play');
    }

    trackPlaybackPosition() {
        if (!this.isPlaying) return;

        // Redraw waveform with current position (handles both bars and playhead)
        this.drawWaveform();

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

        // Ensure canvas is properly sized after screen transition
        requestAnimationFrame(() => {
            this.resizeCanvas();
        });
    }

    resetToSetup() {
        // Stop any playback
        this.autoPlay = false;
        this.pauseAudio();

        // Reset state
        this.playbackPosition = 0;
        this.audioBuffer = null;
        this.waveformData = [];
        this.handleRotation = 0;

        // Clear movement timeout
        if (this.movementTimeout) {
            clearTimeout(this.movementTimeout);
            this.movementTimeout = null;
        }

        // Clear image overlay
        this.imageOverlay.style.backgroundImage = '';

        // Reset file inputs
        this.audioUpload.value = '';
        this.imageUpload.value = '';

        // Reset handle rotation visual
        const knob = this.handle.querySelector('.handle-knob');
        knob.style.transform = 'translateX(-50%)';

        // Switch screens
        this.playerScreen.classList.remove('active');
        this.setupScreen.classList.add('active');

        // Clear canvas
        const ctx = this.waveformCanvas.getContext('2d');
        ctx.clearRect(0, 0, this.waveformCanvas.width, this.waveformCanvas.height);

        // Reset playhead
        this.playhead.style.left = '0';

        // Reset play/pause button
        this.updatePlayPauseButton();
    }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.musicBox = new MusicBox();
});
