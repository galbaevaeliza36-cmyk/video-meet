

const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");

const localPlaceholder = document.getElementById("localPlaceholder");
const remotePlaceholder = document.getElementById("remotePlaceholder");

const joinButton = document.getElementById("joinButton");
const endButton = document.getElementById("endButton");

const micButton = document.getElementById("micButton");
const cameraButton = document.getElementById("cameraButton");

const micText = document.getElementById("micText");
const cameraText = document.getElementById("cameraText");

const connectionStatus = document.getElementById("connectionStatus");
const connectionIndicator = document.getElementById("connectionIndicator");
const notice = document.getElementById("notice");

// Элементы записи

const recordButton = document.getElementById("recordButton");
const recordText = document.getElementById("recordText");
const recordStatus = document.getElementById("recordStatus");




const SIGNALING_SERVER =
    "wss://inai-col3.fishrungames.com/signaling/";

const configuration = {
    iceServers: [
        {
            urls: "stun:stun.l.google.com:19302"
        }
    ]
};




let localStream = null;
let remoteStream = null;

let peerConnection = null;
let socket = null;

let remoteId = null;
let clientId = crypto.randomUUID();

let helloInterval = null;
let pendingCandidates = [];

let isInitiator = false;
let isMicEnabled = true;
let isCameraEnabled = true;


// Переменные записи

let mediaRecorder = null;
let recordedChunks = [];

let isRecording = false;
let recordPending = false;

let recordingCanvas = null;
let recordingContext = null;

let canvasStream = null;
let audioContext = null;
let audioDestination = null;

let animationFrame = null;



function updateStatus(text, status) {

    connectionStatus.textContent = text;

    const indicatorText = {
        waiting: "Ожидание",
        connecting: "Подключение",
        connected: "Подключено",
        disconnected: "Отключено"
    };

    connectionIndicator.lastChild.textContent =
        " " + indicatorText[status];

    const dot = connectionIndicator.querySelector("span");

    const colors = {
        waiting: "#f0b84b",
        connecting: "#8175ff",
        connected: "#37d996",
        disconnected: "#e34455"
    };

    dot.style.background = colors[status];
}




function sendMessage(message) {

    if (socket && socket.readyState === WebSocket.OPEN) {

        socket.send(JSON.stringify(message));

    }
}




async function startCall() {

    try {

        joinButton.disabled = true;

        notice.textContent =
            "Запрашиваем доступ к камере и микрофону...";

        localStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
        });

        // Показываем собственное видео

        localVideo.srcObject = localStream;
        localVideo.style.display = "block";

        localPlaceholder.style.display = "none";

        // Включаем кнопки управления

        micButton.disabled = false;
        cameraButton.disabled = false;
        endButton.disabled = false;

        // Подключаемся к серверу

        updateStatus("Подключаемся к серверу...", "connecting");

        socket = new WebSocket(SIGNALING_SERVER);

        socket.onopen = () => {

            console.log("WebSocket connected");

            notice.textContent =
                "Ожидаем подключения собеседника...";

            updateStatus("Ожидание собеседника...", "waiting");

            sendMessage({
                type: "hello",
                id: clientId
            });

            helloInterval = setInterval(() => {

                if (!remoteId) {

                    sendMessage({
                        type: "hello",
                        id: clientId
                    });

                }

            }, 1000);

        };


        socket.onmessage = async (event) => {

            try {

                const message = JSON.parse(event.data);

                console.log("Received:", message);

                await handleMessage(message);

            } catch (error) {

                console.error("Message error:", error);

            }

        };


        socket.onerror = (error) => {

            console.error("WebSocket error:", error);

            notice.textContent =
                "Ошибка подключения к серверу.";

            updateStatus("Ошибка сервера", "disconnected");

        };


        socket.onclose = () => {

            console.log("WebSocket disconnected");

            clearInterval(helloInterval);

        };

    } catch (error) {

        console.error("Start call error:", error);

        notice.textContent =
            "Не удалось получить доступ к камере или микрофону.";

        joinButton.disabled = false;

        updateStatus("Ошибка подключения", "disconnected");

        stopLocalMedia();

    }

}


// =====================================
// 7. HANDLE WEBSOCKET MESSAGES
// =====================================

async function handleMessage(message) {

    // Подключение нового пользователя

    if (message.type === "hello") {

        if (!message.id || message.id === clientId) {
            return;
        }

        if (remoteId && remoteId !== message.id) {

            resetPeerConnection();

        }

        if (!remoteId) {

            remoteId = message.id;

            clearInterval(helloInterval);

            console.log("Peer connected:", remoteId);

            isInitiator = clientId < remoteId;

            createPeerConnection();

            updateStatus("Собеседник найден", "connecting");

            notice.textContent =
                "Устанавливаем видеосоединение...";

            if (isInitiator) {

                await createOffer();

            }

        }

        return;

    }


    // Получили Offer

    if (message.type === "offer") {

        if (!peerConnection) {

            createPeerConnection();

        }

        await peerConnection.setRemoteDescription(
            new RTCSessionDescription(message.offer)
        );

        await processPendingCandidates();

        const answer = await peerConnection.createAnswer();

        await peerConnection.setLocalDescription(answer);

        sendMessage({
            type: "answer",
            answer: answer
        });

    }


    // Получили Answer

    else if (message.type === "answer") {

        if (!peerConnection) return;

        if (peerConnection.signalingState === "have-local-offer") {

            await peerConnection.setRemoteDescription(
                new RTCSessionDescription(message.answer)
            );

            await processPendingCandidates();

        }

    }


    // Получили ICE Candidate

    else if (message.type === "candidate") {

        if (!peerConnection) return;

        const candidate =
            new RTCIceCandidate(message.candidate);

        if (peerConnection.remoteDescription) {

            await peerConnection.addIceCandidate(candidate);

        } else {

            pendingCandidates.push(candidate);

        }

    }


    // Собеседник отключился

    else if (message.type === "peer-left") {

        console.log("Peer left");

        if (isRecording) {
            stopRecording();
        }

        resetPeerConnection();

        updateStatus("Собеседник отключился", "waiting");

        notice.textContent =
            "Ожидаем нового собеседника...";

        if (socket && socket.readyState === WebSocket.OPEN) {

            clearInterval(helloInterval);

            helloInterval = setInterval(() => {

                if (!remoteId) {

                    sendMessage({
                        type: "hello",
                        id: clientId
                    });

                }

            }, 1000);

        }

    }




    // Получаем запрос на запись

    else if (message.type === "record-request") {

        const accepted = confirm(
            "Собеседник хочет записать видеозвонок.\n\n" +
            "Запись будет содержать ваше видео и звук.\n\n" +
            "Разрешить запись?"
        );

        sendMessage({
            type: "record-response",
            accepted: accepted
        });

        if (accepted) {

            notice.textContent =
                "Вы разрешили запись видеозвонка.";

        } else {

            notice.textContent =
                "Вы отказались от записи.";

        }

    }


    // Получаем ответ на запрос записи

    else if (message.type === "record-response") {

        recordPending = false;

        if (message.accepted) {

            notice.textContent =
                "Собеседник разрешил запись.";

            await startRecording();

        } else {

            notice.textContent =
                "Собеседник отказался от записи.";

            recordButton.disabled = false;

            recordText.textContent = "Начать запись";

        }

    }

}



function createPeerConnection() {

    if (peerConnection) return;

    peerConnection = new RTCPeerConnection(configuration);

    pendingCandidates = [];

    // Создаём поток для видео собеседника

    remoteStream = new MediaStream();

    // Добавляем собственную камеру и микрофон

    localStream.getTracks().forEach(track => {

        peerConnection.addTrack(track, localStream);

    });


    // ICE Candidate

    peerConnection.onicecandidate = (event) => {

        if (event.candidate) {

            sendMessage({
                type: "candidate",
                candidate: event.candidate
            });

        }

    };


    // Получаем видео и звук собеседника

    peerConnection.ontrack = (event) => {

        if (!remoteStream.getTracks().some(
            track => track.id === event.track.id
        )) {

            remoteStream.addTrack(event.track);

        }

        remoteVideo.srcObject = remoteStream;

        remoteVideo.style.display = "block";

        remotePlaceholder.style.display = "none";

    };


    // Состояние соединения

    peerConnection.onconnectionstatechange = () => {

        console.log(
            "Connection state:",
            peerConnection.connectionState
        );

        if (peerConnection.connectionState === "connected") {

            updateStatus("Видеозвонок активен", "connected");

            notice.textContent =
                "Вы успешно подключились к собеседнику!";

            recordButton.disabled = false;

        }

        else if (
            peerConnection.connectionState === "disconnected"
        ) {

            updateStatus("Соединение прервано", "disconnected");

            recordButton.disabled = true;

        }

        else if (peerConnection.connectionState === "failed") {

            updateStatus(
                "Не удалось установить соединение",
                "disconnected"
            );

            notice.textContent =
                "Соединение не удалось. Попробуйте снова.";

            recordButton.disabled = true;

        }

    };

}



async function createOffer() {

    if (!peerConnection) return;

    try {

        const offer = await peerConnection.createOffer();

        await peerConnection.setLocalDescription(offer);

        sendMessage({
            type: "offer",
            offer: offer
        });

        console.log("Offer sent");

    } catch (error) {

        console.error("Offer error:", error);

    }

}


async function processPendingCandidates() {

    while (pendingCandidates.length > 0) {

        const candidate = pendingCandidates.shift();

        try {

            await peerConnection.addIceCandidate(candidate);

        } catch (error) {

            console.error("ICE Candidate error:", error);

        }

    }

}




micButton.addEventListener("click", () => {

    if (!localStream) return;

    isMicEnabled = !isMicEnabled;

    localStream.getAudioTracks().forEach(track => {

        track.enabled = isMicEnabled;

    });

    micText.textContent = isMicEnabled
        ? "Микрофон"
        : "Микрофон выключен";

    micButton.style.background = isMicEnabled
        ? "#26324a"
        : "#e34455";

});




cameraButton.addEventListener("click", () => {

    if (!localStream) return;

    isCameraEnabled = !isCameraEnabled;

    localStream.getVideoTracks().forEach(track => {

        track.enabled = isCameraEnabled;

    });

    cameraText.textContent = isCameraEnabled
        ? "Камера"
        : "Камера выключена";

    cameraButton.style.background = isCameraEnabled
        ? "#26324a"
        : "#e34455";

});



recordButton.addEventListener("click", () => {

    // Если запись уже идёт — останавливаем её

    if (isRecording) {

        stopRecording();

        return;

    }

    if (recordPending) return;

    if (!remoteId || !peerConnection ||
        peerConnection.connectionState !== "connected") {

        notice.textContent =
            "Сначала подключите собеседника.";

        return;

    }

    recordPending = true;

    recordButton.disabled = true;

    recordText.textContent = "Ожидание согласия...";

    notice.textContent =
        "Запрашиваем разрешение собеседника на запись.";

    // Отправляем запрос второму участнику

    sendMessage({
        type: "record-request"
    });

});



async function startRecording() {

    try {

        if (!localStream || !remoteStream) {

            throw new Error("Видео участников недоступно.");

        }

        // Создаём Canvas

        recordingCanvas = document.createElement("canvas");

        recordingCanvas.width = 1280;
        recordingCanvas.height = 720;

        recordingContext = recordingCanvas.getContext("2d");

        // Захватываем видео с Canvas

        canvasStream = recordingCanvas.captureStream(30);



        function drawFrame() {

            const ctx = recordingContext;

            // Фон

            ctx.fillStyle = "#111827";

            ctx.fillRect(0, 0, 1280, 720);

            // Левое окно — собственная камера

            drawVideo(
                localVideo,
                20,
                20,
                620,
                680,
                "Вы"
            );

            // Правое окно — собеседник

            drawVideo(
                remoteVideo,
                640,
                20,
                620,
                680,
                "Собеседник"
            );

            animationFrame =
                requestAnimationFrame(drawFrame);

        }


        function drawVideo(video, x, y, width, height, label) {

            const ctx = recordingContext;

            ctx.fillStyle = "#26324a";

            ctx.fillRect(x, y, width, height);

            if (
                video &&
                video.readyState >= 2 &&
                video.videoWidth > 0
            ) {

                const videoRatio =
                    video.videoWidth / video.videoHeight;

                const boxRatio = width / height;

                let drawWidth;
                let drawHeight;

                if (videoRatio > boxRatio) {

                    drawWidth = width;

                    drawHeight = width / videoRatio;

                } else {

                    drawHeight = height;

                    drawWidth = height * videoRatio;

                }

                const drawX =
                    x + (width - drawWidth) / 2;

                const drawY =
                    y + (height - drawHeight) / 2;

                ctx.drawImage(
                    video,
                    drawX,
                    drawY,
                    drawWidth,
                    drawHeight
                );

            } else {

                ctx.fillStyle = "#ffffff";

                ctx.font = "30px Arial";

                ctx.textAlign = "center";

                ctx.fillText(
                    "Камера выключена",
                    x + width / 2,
                    y + height / 2
                );

            }

            // Подпись участника

            ctx.fillStyle = "rgba(0, 0, 0, 0.6)";

            ctx.fillRect(
                x + 10,
                y + height - 50,
                150,
                35
            );

            ctx.fillStyle = "#ffffff";

            ctx.font = "18px Arial";

            ctx.textAlign = "left";

            ctx.fillText(
                label,
                x + 20,
                y + height - 27
            );

        }


        drawFrame();



        audioContext = new AudioContext();

        audioDestination =
            audioContext.createMediaStreamDestination();

        // Звук первого участника

        const localAudioTracks =
            localStream.getAudioTracks();

        if (localAudioTracks.length > 0) {

            const localAudioStream =
                new MediaStream(localAudioTracks);

            const localAudioSource =
                audioContext.createMediaStreamSource(
                    localAudioStream
                );

            localAudioSource.connect(audioDestination);

        }


        // Звук второго участника

        const remoteAudioTracks =
            remoteStream.getAudioTracks();

        if (remoteAudioTracks.length > 0) {

            const remoteAudioStream =
                new MediaStream(remoteAudioTracks);

            const remoteAudioSource =
                audioContext.createMediaStreamSource(
                    remoteAudioStream
                );

            remoteAudioSource.connect(audioDestination);

        }

        await audioContext.resume();


        const finalStream = new MediaStream([

            ...canvasStream.getVideoTracks(),

            ...audioDestination.stream.getAudioTracks()

        ]);


        // Проверяем поддерживаемый формат

        let options = {};

        if (
            MediaRecorder.isTypeSupported(
                "video/webm;codecs=vp9,opus"
            )
        ) {

            options.mimeType =
                "video/webm;codecs=vp9,opus";

        }

        else if (
            MediaRecorder.isTypeSupported(
                "video/webm;codecs=vp8,opus"
            )
        ) {

            options.mimeType =
                "video/webm;codecs=vp8,opus";

        }


        // Создаём MediaRecorder

        mediaRecorder = new MediaRecorder(
            finalStream,
            options
        );

        recordedChunks = [];


        mediaRecorder.ondataavailable = (event) => {

            if (event.data && event.data.size > 0) {

                recordedChunks.push(event.data);

            }

        };


        // Сохранение записи

        mediaRecorder.onstop = () => {

            const blob = new Blob(recordedChunks, {
                type: "video/webm"
            });

            if (blob.size > 0) {

                const url = URL.createObjectURL(blob);

                const link = document.createElement("a");

                link.href = url;

                link.download =
                    `VideoMeet_${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;

                document.body.appendChild(link);

                link.click();

                link.remove();

                setTimeout(() => {
                    URL.revokeObjectURL(url);
                }, 10000);

                notice.textContent =
                    "Запись сохранена на ваш компьютер!";

            }

            cleanupRecording();

        };


        mediaRecorder.onerror = (event) => {

            console.error("Recording error:", event.error);

            notice.textContent =
                "Ошибка во время записи.";

            cleanupRecording();

        };


        // Начинаем запись

        mediaRecorder.start(1000);

        isRecording = true;

        recordButton.disabled = false;

        recordText.textContent = "Остановить запись";

        recordStatus.style.display = "block";

        notice.textContent =
            "Идёт запись видеозвонка.";

        console.log("Recording started");

    } catch (error) {

        console.error("Recording start error:", error);

        notice.textContent =
            "Не удалось начать запись: " + error.message;

        cleanupRecording();

    }

}


// =====================================
// 15. STOP RECORDING
// =====================================

function stopRecording() {

    if (!mediaRecorder || !isRecording) return;

    isRecording = false;

    recordText.textContent = "Сохраняем запись...";

    recordButton.disabled = true;

    recordStatus.style.display = "none";

    notice.textContent =
        "Подготавливаем видео для сохранения...";

    mediaRecorder.stop();

}



function cleanupRecording() {

    isRecording = false;

    recordPending = false;

    recordStatus.style.display = "none";

    recordText.textContent = "Начать запись";

    recordButton.disabled =
        !peerConnection ||
        peerConnection.connectionState !== "connected";

    if (animationFrame) {

        cancelAnimationFrame(animationFrame);

        animationFrame = null;

    }

    if (canvasStream) {

        canvasStream.getTracks().forEach(track => {
            track.stop();
        });

        canvasStream = null;

    }

    if (audioContext) {

        audioContext.close().catch(console.error);

        audioContext = null;

    }

    recordingCanvas = null;
    recordingContext = null;

    audioDestination = null;

    mediaRecorder = null;

}




function resetPeerConnection() {

    if (peerConnection) {

        peerConnection.ontrack = null;
        peerConnection.onicecandidate = null;
        peerConnection.onconnectionstatechange = null;

        peerConnection.close();

        peerConnection = null;

    }

    remoteId = null;

    remoteStream = null;

    pendingCandidates = [];

    isInitiator = false;

    remoteVideo.srcObject = null;

    remoteVideo.style.display = "none";

    remotePlaceholder.style.display = "flex";

    recordButton.disabled = true;

    recordPending = false;

}




function stopLocalMedia() {

    if (localStream) {

        localStream.getTracks().forEach(track => {

            track.stop();

        });

        localStream = null;

    }

    localVideo.srcObject = null;

    localVideo.style.display = "none";

    localPlaceholder.style.display = "flex";

}




function endCall() {

    // Если запись идёт, сначала сохраняем её

    if (isRecording) {

        stopRecording();

    }

    // Закрываем WebRTC

    resetPeerConnection();

    // Отключаем камеру и микрофон

    stopLocalMedia();

    // Закрываем WebSocket

    if (socket) {

        socket.close();

        socket = null;

    }

    clearInterval(helloInterval);

    // Сбрасываем кнопки

    micButton.disabled = true;

    cameraButton.disabled = true;

    endButton.disabled = true;

    recordButton.disabled = true;

    micButton.style.background = "#26324a";

    cameraButton.style.background = "#26324a";

    micText.textContent = "Микрофон";

    cameraText.textContent = "Камера";

    recordText.textContent = "Начать запись";

    isMicEnabled = true;

    isCameraEnabled = true;

    joinButton.disabled = false;

    updateStatus("Вы отключились", "disconnected");

    notice.textContent =
        "Вы завершили видеозвонок.";

    console.log("Call ended");

}



joinButton.addEventListener("click", startCall);

endButton.addEventListener("click", endCall);




window.addEventListener("beforeunload", () => {

    // При закрытии приложения останавливаем запись

    if (isRecording) {

        stopRecording();

    }

    clearInterval(helloInterval);

    if (peerConnection) {

        peerConnection.close();

    }

    if (localStream) {

        localStream.getTracks().forEach(track => {

            track.stop();

        });

    }

    if (socket) {

        socket.close();

    }

});