import React, { useCallback, useEffect, useRef, useState } from "react";
import "./style.css";
import "./call-fullscreen.css";

const workerUrl = import.meta.env.DEV
  ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`
  : import.meta.env.VITE_WORKER_URL || "ws://localhost:8787";
const iceServers = (() => {
  try { return JSON.parse(import.meta.env.VITE_ICE_SERVERS_JSON || '[{"urls":"stun:stun.l.google.com:19302"}]'); }
  catch { return [{ urls: "stun:stun.l.google.com:19302" }]; }
})();
const turnConfigured = iceServers.some(server =>
  (Array.isArray(server.urls) ? server.urls : [server.urls]).some(url => typeof url === "string" && url.startsWith("turn:")),
);
const humanDuration = seconds => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
async function responseJson(response) {
  const text = await response.text();
  if (!text) throw new Error(`API returned an empty response (HTTP ${response.status}).`);
  try { return JSON.parse(text); }
  catch { throw new Error(`API returned a non-JSON response (HTTP ${response.status}).`); }
}

function navigate(path) {
  history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function Call({ roomId, onSessionEnded }) {
  const [status, setStatus] = useState("Connecting");
  const [error, setError] = useState("");
  const [localQuality, setLocalQuality] = useState({ level: "Unknown", note: "Waiting for connection" });
  const [remoteQuality, setRemoteQuality] = useState({ level: "Unknown", note: "Waiting for peer" });
  const [joinedAt, setJoinedAt] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [myRole, setMyRole] = useState("");
  const [otherRole, setOtherRole] = useState("");
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [peerCount, setPeerCount] = useState(1);
  const [sessionDoubt, setSessionDoubt] = useState(null);
  const [sessionId, setSessionId] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordingError, setRecordingError] = useState("");
  const [tutorVideoFullscreen, setTutorVideoFullscreen] = useState(false);
  const localRef = useRef(null), remoteRef = useRef(null);
  const remoteTileRef = useRef(null);
  const socketRef = useRef(null), pcRef = useRef(null), streamRef = useRef(null);
  const qualityDeadlineRef = useRef(null);
  const candidateQueue = useRef([]), recorderRef = useRef(null), uploadRef = useRef(null);
  const recorderStoppedRef = useRef(Promise.resolve());
  const stopRequestedRef = useRef(false);
  const mediaContextRef = useRef(null), recordingStreamRef = useRef(null), drawRef = useRef(null);
  const startedRef = useRef(false), uploadQueue = useRef(Promise.resolve());
  const leaveAfterRecordingRef = useRef(false);
  const statsPrevious = useRef({ at: 0, bytes: 0 });
  const endedRef = useRef(false);
  const sessionIdRef = useRef("");
  const onSessionEndedRef = useRef(onSessionEnded);

  useEffect(() => { onSessionEndedRef.current = onSessionEnded; }, [onSessionEnded]);

  useEffect(() => {
    const syncFullscreen = () => {
      setTutorVideoFullscreen(
        document.fullscreenElement === remoteTileRef.current ||
        document.webkitFullscreenElement === remoteTileRef.current,
      );
    };
    const exitFallbackFullscreen = event => {
      if (event.key === "Escape" && !document.fullscreenElement &&
        !document.webkitFullscreenElement &&
        remoteTileRef.current?.classList.contains("remote-tile-fullscreen")) {
        setTutorVideoFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    document.addEventListener("webkitfullscreenchange", syncFullscreen);
    document.addEventListener("keydown", exitFallbackFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("webkitfullscreenchange", syncFullscreen);
      document.removeEventListener("keydown", exitFallbackFullscreen);
    };
  }, []);

  const toggleTutorVideoFullscreen = async () => {
    const tile = remoteTileRef.current;
    if (!tile) return;
    const isFullscreen = document.fullscreenElement === tile ||
      document.webkitFullscreenElement === tile;
    if (isFullscreen) {
      const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFullscreen) {
        try {
          await exitFullscreen.call(document);
        } catch {
          setTutorVideoFullscreen(false);
        }
      } else {
        setTutorVideoFullscreen(false);
      }
      return;
    }
    if (tutorVideoFullscreen) {
      setTutorVideoFullscreen(false);
      return;
    }
    const requestFullscreen = tile.requestFullscreen || tile.webkitRequestFullscreen;
    if (requestFullscreen) {
      try {
        await requestFullscreen.call(tile);
        return;
      } catch {
        setTutorVideoFullscreen(true);
        return;
      }
    }
    setTutorVideoFullscreen(true);
  };

  useEffect(() => {
    if (!sessionId) return undefined;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`/api/tutoring/sessions/${sessionId}/status`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("filo-token")}` },
        });
        const data = await responseJson(response);
        if (!response.ok) throw new Error(data.error || "Could not check the session status.");
        if (active && data.status === "ended" && !endedRef.current) {
          endedRef.current = true;
          setStatus("Session ended");
          onSessionEndedRef.current?.(sessionIdRef.current);
        }
      } catch (pollError) {
        if (active) setError(pollError.message);
      }
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sessionId]);

  const stopRecorder = useCallback(async () => {
    const recorder = recorderRef.current;
    if (recorder) {
      if (recorder.state !== "inactive") recorder.stop();
      await recorderStoppedRef.current;
      if (recorderRef.current === recorder) recorderRef.current = null;
    }
    cancelAnimationFrame(drawRef.current);
    recordingStreamRef.current?.getTracks().forEach(track => track.stop());
    recordingStreamRef.current = null;
    mediaContextRef.current?.close().catch(() => {});
    mediaContextRef.current = null;
  }, []);

  const setupRecorder = useCallback(async (token, uploadUrl) => {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      setRecordingError("This browser does not support in-call recording.");
      socketRef.current?.send(JSON.stringify({ type: "record:stop" }));
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 960; canvas.height = 540;
    const context = canvas.getContext("2d");
    const draw = () => {
      context.fillStyle = "#101827"; context.fillRect(0, 0, canvas.width, canvas.height);
      [[localRef.current, 0], [remoteRef.current, 480]].forEach(([video, x]) => {
        if (video?.readyState >= 2) {
          const ratio = Math.min(480 / video.videoWidth, 540 / video.videoHeight);
          const width = video.videoWidth * ratio, height = video.videoHeight * ratio;
          context.drawImage(video, x + (480 - width) / 2, (540 - height) / 2, width, height);
        }
      });
      drawRef.current = requestAnimationFrame(draw);
    };
    draw();
    const mixed = new MediaStream(canvas.captureStream(12).getVideoTracks());
    const audioContext = new AudioContext();
    mediaContextRef.current = audioContext;
    await audioContext.resume();
    const destination = audioContext.createMediaStreamDestination();
    [streamRef.current, pcRef.current?.getReceivers().reduce((s, receiver) => {
      if (receiver.track?.kind === "audio") s.addTrack(receiver.track);
      return s;
    }, new MediaStream())].filter(Boolean).forEach(stream => {
      if (stream.getAudioTracks().length) audioContext.createMediaStreamSource(stream).connect(destination);
    });
    destination.stream.getAudioTracks().forEach(track => mixed.addTrack(track));
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus") ? "video/webm;codecs=vp8,opus" : "video/webm";
    const recorder = new MediaRecorder(mixed, {
      mimeType,
      videoBitsPerSecond: 450_000,
      audioBitsPerSecond: 64_000,
    });
    recordingStreamRef.current = mixed;
    recorderRef.current = recorder;
    let resolveRecorderStopped;
    const recorderStopped = new Promise(resolve => { resolveRecorderStopped = resolve; });
    recorder.onstop = async () => {
      try {
        await uploadQueue.current;
        const { token: auth, uploadUrl: url } = uploadRef.current || {};
        if (auth) {
          const response = await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${auth}` } });
          if (!response.ok && response.status !== 401 && response.status !== 404) {
            throw new Error("Could not finalize the recording.");
          }
        }
        if (leaveAfterRecordingRef.current) {
          leaveAfterRecordingRef.current = false;
          if (socketRef.current?.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({ type: "leave" }));
          }
        }
      } catch {
        setRecordingError("Could not finalize the recording.");
      } finally {
        uploadRef.current = null;
        if (recorderRef.current === recorder) recorderRef.current = null;
        setRecording(false);
        resolveRecorderStopped();
      }
    };
    uploadRef.current = { token, uploadUrl };
    recorder.ondataavailable = event => {
      if (!event.data.size) return;
      const { token: auth, uploadUrl: url } = uploadRef.current || {};
      if (!auth) return;
      uploadQueue.current = uploadQueue.current.then(async () => {
        const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${auth}`, "Content-Type": "video/webm" }, body: event.data });
        if (!response.ok) {
          const message = await response.text();
          throw new Error(message || `Recording upload failed (HTTP ${response.status}).`);
        }
      }).catch(e => setRecordingError(e.message));
    };
    try {
      recorder.start(1_000);
      recorderStoppedRef.current = recorderStopped;
    } catch (startError) {
      recorderRef.current = null;
      uploadRef.current = null;
      throw startError;
    }
    setRecording(true);
    setRecordingError("");
  }, []);

  useEffect(() => {
    let active = true;
    const connect = async () => {
      try {
        const token = localStorage.getItem("filo-token");
        const ticketResponse = await fetch("/api/classes/ticket", {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ roomId }),
        });
        const ticketData = await ticketResponse.json();
        if (!ticketResponse.ok) throw new Error(ticketData.error || "Sign in to join this session.");
        sessionIdRef.current = ticketData.sessionId;
        setSessionId(ticketData.sessionId);
        setSessionDoubt(ticketData.doubt || null);
        const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        if (!active) { media.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = media;
        if (localRef.current) localRef.current.srcObject = media;
        const url = new URL(workerUrl);
        url.searchParams.set("room", roomId);
        url.searchParams.set("ticket", ticketData.ticket);
        const socket = new WebSocket(url);
        socketRef.current = socket;
        socket.onopen = () => setStatus("Waiting for your tutor or student");
        socket.onerror = () => setError("Could not connect to the call server. Check your connection and try again.");
        socket.onmessage = async event => {
          const msg = JSON.parse(event.data);
          if (msg.type === "joined") {
            setMyRole(msg.role || "");
            const other = msg.peers.find(peer => peer.id !== msg.id);
            setOtherRole(other?.role || "");
            setPeerCount(msg.peers.length || 1);
            if (other) setRemoteQuality({ level: other.quality, note: other.note });
            setStatus(msg.peers.length ? "Connecting" : "Waiting for your tutor or student");
            if (other) {
              clearTimeout(qualityDeadlineRef.current);
              qualityDeadlineRef.current = setTimeout(() => {
                if (pcRef.current?.connectionState === "connected" || socket.readyState !== WebSocket.OPEN) return;
                const quality = { level: "Poor", note: "Connection not established; check network or TURN settings" };
                setLocalQuality(quality);
                setError(turnConfigured
                  ? "The session is ready, but video could not connect. Check both networks or your TURN server settings."
                  : "The session is ready, but this network needs a TURN relay for video. Configure VITE_ICE_SERVERS_JSON with your TURN server.");
                socket.send(JSON.stringify({ type: "telemetry", quality }));
              }, 12_000);
            }
            if (!pcRef.current) {
              const pc = new RTCPeerConnection({ iceServers });
              pcRef.current = pc;
              let connectedOnce = false;
              media.getTracks().forEach(track => pc.addTrack(track, media));
              pc.ontrack = e => {
                if (remoteRef.current) remoteRef.current.srcObject = e.streams[0];
                setStatus("In call");
              };
              pc.onicecandidate = e => {
                if (e.candidate) socket.send(JSON.stringify({ type: "signal", data: { candidate: e.candidate } }));
              };
              pc.onconnectionstatechange = () => {
                const reportQuality = (level, note) => {
                  setLocalQuality({ level, note });
                  if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: "telemetry", quality: { level, note } }));
                  }
                };
                if (pc.connectionState === "connected") {
                  clearTimeout(qualityDeadlineRef.current);
                  connectedOnce = true;
                  setStatus("In call");
                  setError("");
                  reportQuality("Good", "Connected; measuring network quality");
                } else if (pc.connectionState === "disconnected") {
                  reportQuality("Poor", "Peer connection lost");
                } else if (pc.connectionState === "failed") {
                  clearTimeout(qualityDeadlineRef.current);
                  setError(turnConfigured
                    ? "The room is reachable, but video could not connect. Check both networks or your TURN server settings."
                    : "The room is reachable, but this network needs a TURN relay for video. Configure VITE_ICE_SERVERS_JSON with your TURN server.");
                  reportQuality("Poor", "Peer connection failed");
                } else if (pc.connectionState === "connecting") {
                  reportQuality("Unknown", "Establishing peer connection");
                } else if (pc.connectionState === "new") {
                  reportQuality("Unknown", "Waiting for peer connection");
                }
                if (pc.connectionState === "failed" || (pc.connectionState === "disconnected" && connectedOnce)) {
                  setStatus("Connection interrupted");
                  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "network_lost" }));
                }
              };
            }
          } else if (msg.type === "peer_joined") {
            setOtherRole(msg.peer.role || "");
            setPeerCount(2); setStatus("Connecting");
            const pc = pcRef.current;
            clearTimeout(qualityDeadlineRef.current);
            qualityDeadlineRef.current = setTimeout(() => {
              if (pc?.connectionState === "connected" || socket.readyState !== WebSocket.OPEN) return;
              const quality = { level: "Poor", note: "Connection not established; check network or TURN settings" };
              setLocalQuality(quality);
              setError(turnConfigured
                ? "The session is ready, but video could not connect. Check both networks or your TURN server settings."
                : "The session is ready, but this network needs a TURN relay for video. Configure VITE_ICE_SERVERS_JSON with your TURN server.");
              socket.send(JSON.stringify({ type: "telemetry", quality }));
            }, 12_000);
            if (pc && !startedRef.current) {
              startedRef.current = true;
              await pc.setLocalDescription(await pc.createOffer());
              socket.send(JSON.stringify({ type: "signal", data: { description: pc.localDescription } }));
            }
          } else if (msg.type === "signal") {
            const pc = pcRef.current;
            if (msg.data.description) {
              await pc.setRemoteDescription(msg.data.description);
              for (const candidate of candidateQueue.current.splice(0)) await pc.addIceCandidate(candidate);
              if (msg.data.description.type === "offer") {
                await pc.setLocalDescription(await pc.createAnswer());
                socket.send(JSON.stringify({ type: "signal", data: { description: pc.localDescription } }));
              }
            } else if (msg.data.candidate) {
              if (pc.remoteDescription) await pc.addIceCandidate(msg.data.candidate);
              else candidateQueue.current.push(msg.data.candidate);
            }
          } else if (msg.type === "peer_quality") {
            setRemoteQuality({ level: msg.quality, note: msg.note });
          } else if (msg.type === "telemetry_ack") {
            setLocalQuality({ level: msg.quality, note: msg.note });
          } else if (msg.type === "record:started") {
            setRecording(true);
            setRecordingError("");
          } else if (msg.type === "record:upload_token") {
            const uploadUrl = import.meta.env.DEV ? `${window.location.origin}/recording/${roomId}` : msg.uploadUrl;
            stopRequestedRef.current = false;
            try {
              await setupRecorder(msg.token, uploadUrl);
              if (stopRequestedRef.current && recorderRef.current) await stopRecorder();
            }
            catch {
              setRecordingError("Could not initialize recording in this browser.");
              uploadRef.current = null;
              if (recorderRef.current?.state === "inactive") recorderRef.current = null;
              socket.send(JSON.stringify({ type: "record:stop" }));
            }
          } else if (msg.type === "record:stopped") {
            if (recorderRef.current) await stopRecorder();
            setRecording(false);
          } else if (msg.type === "record:stop_requested") {
            stopRequestedRef.current = true;
            if (recorderRef.current) await stopRecorder();
          } else if (msg.type === "record:error") {
            setRecordingError(msg.message);
          } else if (msg.type === "call_ended") {
            if (!endedRef.current) {
              endedRef.current = true;
              setStatus("Session ended");
              if (recorderRef.current) await stopRecorder();
              setRecording(false);
              setPeerCount(0);
              onSessionEndedRef.current?.(sessionIdRef.current);
            }
          } else if (msg.type === "error") setError(msg.message);
          if (msg.type === "call_started") {
            startedRef.current = true;
            setJoinedAt(Date.now());
          }
        };
        socket.onclose = event => {
          clearTimeout(qualityDeadlineRef.current);
          streamRef.current?.getTracks().forEach(track => track.stop());
          pcRef.current?.close();
          if (active && event.code === 1008) {
            if (event.reason.toLowerCase().includes("ended")) {
              endedRef.current = true;
              setStatus("Session ended");
              onSessionEndedRef.current?.(sessionIdRef.current);
            } else setError("This session is not available in another call window.");
          } else if (active && !endedRef.current) setStatus("Disconnected");
        };
      } catch (e) {
        setError(e.name === "NotAllowedError" ? "Please allow camera and microphone access to join." : e.message || "Camera or microphone is unavailable.");
        setStatus("Unable to join");
      }
    };
    connect();
    return () => {
      active = false;
      clearTimeout(qualityDeadlineRef.current);
      socketRef.current?.close();
      pcRef.current?.close();
      streamRef.current?.getTracks().forEach(track => track.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
      cancelAnimationFrame(drawRef.current);
      mediaContextRef.current?.close().catch(() => {});
    };
  }, [roomId, setupRecorder, stopRecorder]);

  useEffect(() => {
    const resumeVideo = () => {
      if (document.visibilityState !== "visible") return;
      [localRef.current, remoteRef.current].forEach(video => {
        if (video?.srcObject && video.paused) video.play().catch(() => {});
      });
    };
    document.addEventListener("visibilitychange", resumeVideo);
    window.addEventListener("pageshow", resumeVideo);
    return () => {
      document.removeEventListener("visibilitychange", resumeVideo);
      window.removeEventListener("pageshow", resumeVideo);
    };
  }, []);

  useEffect(() => {
    if (!joinedAt) return undefined;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - joinedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [joinedAt]);

  useEffect(() => {
    const timer = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState !== "connected") return;
      let stats;
      try { stats = await pc.getStats(); }
      catch {
        const quality = { level: "Fair", note: "Connected; detailed network stats unavailable" };
        setLocalQuality(quality);
        socketRef.current?.readyState === WebSocket.OPEN &&
          socketRef.current.send(JSON.stringify({ type: "telemetry", quality }));
        return;
      }
      let selectedPairId = null, rtt = null, jitter = 0, lost = 0, received = 0, bytes = 0;
      stats.forEach(report => {
        if (report.type === "transport" && report.selectedCandidatePairId) selectedPairId = report.selectedCandidatePairId;
      });
      stats.forEach(report => {
        if (report.type === "candidate-pair" &&
            (report.id === selectedPairId || report.selected === true ||
              (!selectedPairId && report.state === "succeeded" && report.nominated)) &&
            report.currentRoundTripTime != null) rtt = report.currentRoundTripTime * 1000;
        if (report.type === "inbound-rtp" && !report.isRemote) {
          jitter = Math.max(jitter, (report.jitter || 0) * 1000);
          lost += report.packetsLost || 0;
          received += report.packetsReceived || 0;
          bytes += report.bytesReceived || 0;
        }
        if (report.type === "outbound-rtp" && !report.isRemote) bytes += report.bytesSent || 0;
      });
      const loss = received + lost ? Math.max(0, lost) * 100 / (received + Math.max(0, lost)) : 0;
      const now = Date.now(), previous = statsPrevious.current;
      const bitrateKbps = previous.at ? Math.max(0, Math.round((bytes - previous.bytes) * 8 / (now - previous.at))) : 0;
      statsPrevious.current = { at: now, bytes };
      const level = rtt == null
        ? loss > 8 || jitter > 100 ? "Poor" : loss > 3 || jitter > 50 ? "Fair" : "Good"
        : rtt < 100 && loss < 1 && jitter < 20 ? "Excellent"
          : rtt < 200 && loss < 3 ? "Good"
            : rtt < 350 && loss < 8 ? "Fair" : "Poor";
      const note = `${rtt == null ? "RTT unavailable" : `${Math.round(rtt)} ms RTT`} · ${loss.toFixed(1)}% loss · ${Math.round(jitter)} ms jitter · ${bitrateKbps} kbps`;
      setLocalQuality({ level, note });
      socketRef.current?.readyState === WebSocket.OPEN && socketRef.current.send(JSON.stringify({ type: "telemetry", quality: { level, note } }));
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const leave = async () => {
    if (endedRef.current) {
      onSessionEndedRef.current?.(sessionIdRef.current);
      return;
    }
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      setStatus("Ending call…");
      if (recorderRef.current?.state === "recording") {
        leaveAfterRecordingRef.current = true;
        recorderRef.current.stop();
      } else {
        socketRef.current.send(JSON.stringify({ type: "leave" }));
      }
      return;
    }
    if (!sessionIdRef.current) {
      onSessionEndedRef.current?.("");
      return;
    }
    setStatus("Ending session…");
    try {
      const response = await fetch(`/api/tutoring/sessions/${sessionIdRef.current}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("filo-token")}` },
      });
      const data = await responseJson(response);
      if (!response.ok) throw new Error(data.error || "Could not end the session.");
      endedRef.current = true;
      onSessionEndedRef.current?.(sessionIdRef.current);
    } catch (leaveError) {
      setError(leaveError.message);
    }
  };
  return <main className="call-shell">
    <header className="call-top">
      <button className="wordmark" onClick={leave}> <span className="brand-mark">f</span> filo</button>
      <div className="room-info"><span className="status-dot" />{status}{sessionDoubt && <span className="room-code">{sessionDoubt.subject} · Class {sessionDoubt.classLevel}</span>}</div>
      <div className="top-right">{joinedAt && <span className="timer">{humanDuration(elapsed)}</span>}<button className="danger small" onClick={leave}>{endedRef.current ? "Back to dashboard" : "Leave session"}</button></div>
    </header>
    {error && <div className="notice error-notice">{error}<button onClick={leave}>Back to dashboard</button></div>}
    {sessionDoubt?.question && <div className="notice session-question"><strong>{sessionDoubt.subject} · Class {sessionDoubt.classLevel}</strong><p>{sessionDoubt.question}</p></div>}
    {recordingError && <div className="notice error-notice">{recordingError}</div>}
    <section className="call-layout">
      <div className="stage">
        <div className="video-grid">
          <article
            ref={remoteTileRef}
            className={`video-tile remote-tile ${tutorVideoFullscreen ? "remote-tile-fullscreen" : ""}`}
          >
            <video ref={remoteRef} autoPlay playsInline />
            {((myRole === "student" && otherRole === "tutor" && peerCount > 1) || tutorVideoFullscreen) && (
              <button
                className="tutor-video-fullscreen"
                type="button"
                aria-label={tutorVideoFullscreen ? "Exit full screen" : "View tutor video full screen"}
                title={tutorVideoFullscreen ? "Exit full screen" : "Full screen"}
                onClick={toggleTutorVideoFullscreen}
              >
                {tutorVideoFullscreen ? "Exit full screen" : "Full screen"}
              </button>
            )}
            {peerCount < 2 && <div className="waiting"><div className="waiting-orbit">✦</div><strong>Waiting for your tutor or student</strong><span>Your private one-to-one session is ready.</span></div>}
            <span className="tile-name">Other participant{otherRole && ` (${otherRole})`}</span><Quality quality={remoteQuality} />
          </article>
          <article className={`video-tile local-tile ${cameraOff ? "camera-off" : ""}`}>
            <video ref={localRef} autoPlay muted playsInline />
            {cameraOff && <div className="camera-cover">Camera off</div>}
            <span className="tile-name">{`You${myRole ? ` (${myRole})` : ""}`}</span><Quality quality={localQuality} />
          </article>
        </div>
        <div className="controls">
          <button className={`control ${muted ? "active" : ""}`} onClick={() => { streamRef.current?.getAudioTracks().forEach(t => { t.enabled = muted; }); setMuted(!muted); }}><span>{muted ? "◌" : "◖"}</span>{muted ? "Unmute" : "Mute"}</button>
          <button className={`control ${cameraOff ? "active" : ""}`} onClick={() => { streamRef.current?.getVideoTracks().forEach(t => { t.enabled = cameraOff; }); setCameraOff(!cameraOff); }}><span>▣</span>{cameraOff ? "Camera on" : "Camera off"}</button>
        </div>
      </div>
    </section>
  </main>;
}

function Quality({ quality }) {
  const cls = (quality.level || "Unknown").toLowerCase();
  return <div className={`quality ${cls}`} title={quality.note}><i />{quality.level}<span className="quality-note">{quality.note}</span></div>;
}

function Admin() {
  const [authenticated, setAuthenticated] = useState(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState("live");
  const [live, setLive] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [playingUrl, setPlayingUrl] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [liveRes, pastRes] = await Promise.all([
        fetch("/api/admin/live"), fetch("/api/admin/sessions?status=ended"),
      ]);
      if (liveRes.status === 401) { setAuthenticated(false); return; }
      const liveData = await responseJson(liveRes);
      const pastData = await responseJson(pastRes);
      if (!liveRes.ok || !pastRes.ok) throw new Error(liveData.error || pastData.error || "Could not load admin data.");
      setLive(liveData); setSessions(pastData.sessions);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    fetch("/api/admin/session").then(responseJson).then(data => {
      setAuthenticated(data.authenticated);
      if (data.authenticated) loadData();
    }).catch(() => { setAuthenticated(false); setError("Could not connect to the admin API."); });
  }, [loadData]);
  useEffect(() => {
    if (!authenticated) return undefined;
    const timer = setInterval(loadData, 10_000);
    return () => clearInterval(timer);
  }, [authenticated, loadData]);

  const login = async e => {
    e.preventDefault(); setError("");
    try {
      const response = await fetch("/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
      const result = await responseJson(response);
      if (!response.ok) throw new Error(result.error || "Login failed");
      setAuthenticated(true); setPassword(""); await loadData();
    } catch (e) { setError(e.message); }
  };
  const logout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    setAuthenticated(false); setLive(null); setSessions([]);
  };
  const openRecording = async id => {
    try {
      const response = await fetch(`/api/admin/recording/${id}`);
      const data = await responseJson(response);
      if (!response.ok) throw new Error(data.error || "Recording unavailable");
      setPlayingUrl(data.url);
    } catch (e) { setError(e.message); }
  };
  if (authenticated === null) return <div className="admin-loading">Loading admin…</div>;
  if (!authenticated) return <main className="admin-login">
    <a className="back-home" href="/" onClick={e => { e.preventDefault(); navigate("/"); }}>← Back to Filo</a>
    <form className="login-card" onSubmit={login}><span className="brand-mark">f</span><h1>Admin sign in</h1><p>Authorized access only.</p>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required maxLength="512" /></label>
      {error && <div className="inline-error">{error}</div>}<button className="primary">Sign in</button>
    </form>
  </main>;
  const active = live?.sessions || [];

  return <main className="admin-page">
    <header className="admin-top"><button className="wordmark" onClick={() => navigate("/")}><span className="brand-mark">f</span> filo <small>ADMIN</small></button><div><span className="admin-live-dot" /> Admin console <button className="secondary" onClick={logout}>Sign out</button></div></header>
    <div className="admin-content">
      <div className="admin-title"><div><div className="eyebrow">OPERATIONS</div><h1>Call analytics</h1><p>Live room health and recent meeting history.</p></div><button className="secondary" onClick={loadData}>{loading ? "Refreshing…" : "↻ Refresh"}</button></div>
      {error && <div className="notice error-notice">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
      <div className="metric-grid">
        <Metric label="Live sessions" value={live?.activeRooms ?? "—"} note="Across signaling worker" />
        <Metric label="Worker memory" value={live?.server ? `${Math.round((live.server.memoryTotal - live.server.memoryFree) / 1024 ** 3)} GB` : "—"} note={live?.server ? `${Math.round(live.server.memoryTotal / 1024 ** 3)} GB total` : "Unavailable"} />
        <Metric label="CPU load (1m)" value={live?.server?.loadAverage?.[0] ?? "—"} note={`${live?.server?.cpuCount ?? "—"} logical cores`} />
        <Metric label="Worker uptime" value={live?.server ? humanDuration(live.server.uptimeSec ?? live.server.apiUptimeSec) : "—"} note={live?.unavailable ? "Worker analytics unavailable" : "Signaling worker"} />
      </div>
      <div className="admin-tabs"><button className={tab === "live" ? "selected" : ""} onClick={() => setTab("live")}>Live server analytics <span>{active.length}</span></button><button className={tab === "past" ? "selected" : ""} onClick={() => setTab("past")}>Past meetings <span>{sessions.length}</span></button></div>
      {tab === "live" ? <section className="admin-card">
        <div className="card-title"><div><h2>Active sessions</h2><p>Rooms update every 10 seconds.</p></div><span className="live-pill"><i /> LIVE</span></div>
        {!active.length ? <div className="empty-table">No active calls right now.</div> : <div className="table-scroll"><table><thead><tr><th>ROOM</th><th>STARTED</th><th>PARTICIPANTS</th><th>ELAPSED</th><th>CONNECTION QUALITY</th></tr></thead><tbody>
          {active.map(room => <tr key={room.roomId} onClick={() => setSelected(selected === room.roomId ? null : room.roomId)}><td><code>{room.roomId}</code>{selected === room.roomId && <small className="row-detail">Second joined: {room.secondJoinedAt ? new Date(room.secondJoinedAt).toLocaleString() : "Waiting for second participant"}</small>}</td><td>{new Date(room.startedAt).toLocaleTimeString()}</td><td><span className="participant-state">{room.participants === 2 ? "● 2 participants" : "○ Solo"}</span></td><td>{humanDuration(room.elapsedSec)}</td><td>{room.peers.map(peer => <span className={`quality-mini ${(peer.quality || "unknown").toLowerCase()}`} title={`${peer.id} — ${peer.note}`} key={peer.id}>{peer.role}: {peer.quality}</span>)}</td></tr>)}
        </tbody></table></div>}
      </section> : <section className="admin-card">
        <div className="card-title"><div><h2>Recent meetings</h2><p>Latest 100 completed sessions.</p></div><span className="records-count">{sessions.length} records</span></div>
        {!sessions.length ? <div className="empty-table">Completed tutoring sessions will appear here.</div> : <div className="table-scroll"><table><thead><tr><th>STARTED</th><th>SECOND JOINED</th><th>ENDED</th><th>DURATION</th><th>PARTICIPANTS</th><th>RECORDING</th></tr></thead><tbody>
          {sessions.map(item => <tr key={item._id}><td>{new Date(item.startedAt).toLocaleString()}</td><td>{item.secondJoinedAt ? new Date(item.secondJoinedAt).toLocaleString() : "—"}</td><td>{item.endedAt ? new Date(item.endedAt).toLocaleString() : "—"}</td><td>{humanDuration(item.durationSec || 0)}</td><td>{item.peakParticipants === 2 ? "2 people" : "Solo"}</td><td>{item.recordingKey ? <button className="play-link" onClick={() => openRecording(item._id)}>↗ Play / download</button> : "—"}</td></tr>)}
        </tbody></table></div>}
      </section>}
      <p className="admin-footnote">Connection metrics are live snapshots. Session details are saved securely, and recording access links expire after 5 minutes.</p>
    </div>
    {playingUrl && <div className="modal-backdrop" onClick={() => setPlayingUrl("")}><div className="recording-modal" onClick={e => e.stopPropagation()}><button className="icon-btn close-modal" onClick={() => setPlayingUrl("")}>×</button><video src={playingUrl} controls autoPlay /><a className="primary" href={playingUrl} target="_blank" rel="noreferrer">Open / download recording</a></div></div>}
  </main>;
}

function Metric({ label, value, note }) {
  return <article className="metric"><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

