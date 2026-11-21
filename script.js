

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
let peerConnection = null;
let socket = null;

let remoteId = null;
let clientId = crypto.randomUUID();

let helloInterval = null;
let pendingCandidates = [];

let isInitiator = false;
let isMicEnabled = true;
let isCameraEnabled = true;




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

        notice.textContent = "Запрашиваем доступ к камере и микрофону...";

        // Получаем камеру и микрофон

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

        // Подключаемся к WebSocket

        updateStatus("Подключаемся к серверу...", "connecting");

        socket = new WebSocket(SIGNALING_SERVER);

        socket.onopen = () => {

            console.log("WebSocket connected");

            notice.textContent = "Ожидаем подключения собеседника...";

            updateStatus("Ожидание собеседника...", "waiting");

            // Отправляем hello повторно.
            // Это нужно, чтобы первый клиент не пропустил
            // сообщение второго клиента.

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


        // Получаем сообщения от второго пользователя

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

            notice.textContent = "Ошибка подключения к серверу.";

            updateStatus("Ошибка сервера", "disconnected");

        };


        socket.onclose = () => {

            console.log("WebSocket disconnected");

            clearInterval(helloInterval);

        };

    } catch (error) {

        console.error("Start call error:", error);

        notice.textContent =
            "Не удалось получить доступ к камере или микрофону. Проверьте разрешения браузера.";

        joinButton.disabled = false;

        updateStatus("Ошибка подключения", "disconnected");

        stopLocalMedia();

    }

}




async function handleMessage(message) {

    // Пользователь сообщил о подключении

    if (message.type === "hello") {

        if (!message.id || message.id === clientId) {
            return;
        }

        // Если подключился новый собеседник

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

            notice.textContent = "Устанавливаем видеосоединение...";

            // Только один пользователь создаёт Offer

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

        const candidate = new RTCIceCandidate(message.candidate);

        if (peerConnection.remoteDescription) {

            await peerConnection.addIceCandidate(candidate);

        } else {

            pendingCandidates.push(candidate);

        }

    }


    // Собеседник отключился

    else if (message.type === "peer-left") {

        console.log("Peer left");

        resetPeerConnection();

        updateStatus("Собеседник отключился", "waiting");

        notice.textContent = "Ожидаем нового собеседника...";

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

}




function createPeerConnection() {

    if (peerConnection) return;

    peerConnection = new RTCPeerConnection(configuration);

    pendingCandidates = [];

    // Добавляем камеру и микрофон в соединение

    localStream.getTracks().forEach(track => {

        peerConnection.addTrack(track, localStream);

    });


    // Когда появляется ICE Candidate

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

        if (event.streams && event.streams[0]) {

            remoteVideo.srcObject = event.streams[0];

            remoteVideo.style.display = "block";

            remotePlaceholder.style.display = "none";

        }

    };


    // Отслеживаем состояние соединения

    peerConnection.onconnectionstatechange = () => {

        console.log(
            "Connection state:",
            peerConnection.connectionState
        );

        if (peerConnection.connectionState === "connected") {

            updateStatus("Видеозвонок активен", "connected");

            notice.textContent = "Вы успешно подключились к собеседнику!";

        }

        else if (
            peerConnection.connectionState === "disconnected"
        ) {

            updateStatus("Соединение прервано", "disconnected");

        }

        else if (peerConnection.connectionState === "failed") {

            updateStatus("Не удалось установить соединение", "disconnected");

            notice.textContent =
                "Соединение не удалось. Попробуйте подключиться снова.";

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


// =====================================
// 9. PROCESS ICE CANDIDATES
// =====================================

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




function resetPeerConnection() {

    if (peerConnection) {

        peerConnection.ontrack = null;
        peerConnection.onicecandidate = null;
        peerConnection.onconnectionstatechange = null;

        peerConnection.close();

        peerConnection = null;

    }

    remoteId = null;

    pendingCandidates = [];

    isInitiator = false;

    remoteVideo.srcObject = null;

    remoteVideo.style.display = "none";

    remotePlaceholder.style.display = "flex";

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

    // Закрываем соединение WebRTC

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

    micButton.style.background = "#26324a";
    cameraButton.style.background = "#26324a";

    micText.textContent = "Микрофон";
    cameraText.textContent = "Камера";

    isMicEnabled = true;
    isCameraEnabled = true;

    joinButton.disabled = false;

    updateStatus("Вы отключились", "disconnected");

    notice.textContent = "Вы завершили видеозвонок.";

    console.log("Call ended");

}




joinButton.addEventListener("click", startCall);

endButton.addEventListener("click", endCall);




window.addEventListener("beforeunload", () => {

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