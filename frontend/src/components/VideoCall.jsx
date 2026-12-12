import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from './ui/Button';
import { Card, CardContent } from './ui/Card';
import { Mic, MicOff, Video, VideoOff, Phone, Copy, Check, Wifi } from 'lucide-react';
import { videoCallAPI, SOCKET_URL } from '../lib/api';
import io from 'socket.io-client';

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

const VideoCall = () => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [localStream, setLocalStream] = useState(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [mediaNotice, setMediaNotice] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const localVideoRef = useRef();
  const remoteVideoRef = useRef();
  const peerConnectionRef = useRef(null);
  const socketRef = useRef(null);
  const localStreamRef = useRef(null);
  const pendingIceRef = useRef([]);

  useEffect(() => {
    let active = true;

    const cleanupMediaAndSockets = () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
        localStreamRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
        peerConnectionRef.current = null;
      }
    };

    const endCallCleanup = async () => {
      try {
        const callId = localStorage.getItem('currentCallId');
        if (callId) {
          await videoCallAPI.endCall(callId);
          localStorage.removeItem('currentCallId');
        }
      } catch (error) {
        console.error('Error ending call:', error);
      }
      cleanupMediaAndSockets();
      navigate(-1);
    };

    const acquireMediaWithFallback = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaNotice('Browser media API unavailable — joined room in listen/signaling mode.');
        return null;
      }
      try {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          if (active) {
            setAudioOnlyMode(true);
            setIsVideoOff(true);
            setMediaNotice('Camera unavailable — connected in low-bandwidth audio mode.');
          }
          return audioStream;
        } catch {
          if (active) {
            setIsVideoOff(true);
            setIsMuted(true);
            setMediaNotice('Camera & microphone blocked — joined room in receive-only signaling mode.');
          }
          return null;
        }
      }
    };

    const flushIceQueue = async (pc) => {
      while (pendingIceRef.current.length > 0) {
        const candidate = pendingIceRef.current.shift();
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          console.warn('Queued ICE candidate skipped:', err.message);
        }
      }
    };

    const initializeCall = async () => {
      const stream = await acquireMediaWithFallback();
      if (!active) {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        return;
      }

      if (stream) {
        localStreamRef.current = stream;
        setLocalStream(stream);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      }

      const newSocket = io(SOCKET_URL, {
        transports: ['websocket', 'polling'],
      });
      socketRef.current = newSocket;

      const peerConnection = new RTCPeerConnection(ICE_SERVERS);
      peerConnectionRef.current = peerConnection;

      if (stream) {
        stream.getTracks().forEach((track) => {
          peerConnection.addTrack(track, stream);
        });
      }

      peerConnection.ontrack = (event) => {
        const [incomingStream] = event.streams;
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = incomingStream;
        }
        setIsConnected(true);
      };

      peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
          newSocket.emit('iceCandidate', {
            roomId,
            candidate: event.candidate,
          });
        }
      };

      peerConnection.onconnectionstatechange = () => {
        if (['disconnected', 'failed'].includes(peerConnection.connectionState)) {
          setIsConnected(false);
        } else if (peerConnection.connectionState === 'connected') {
          setIsConnected(true);
        }
      };

      newSocket.emit('joinVideoRoom', roomId);

      newSocket.on('userJoined', async () => {
        try {
          const offer = await peerConnection.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: true,
          });
          await peerConnection.setLocalDescription(offer);
          newSocket.emit('offer', { roomId, offer });
        } catch (err) {
          console.error('Offer creation failed:', err);
        }
      });

      newSocket.on('offer', async (data) => {
        try {
          await peerConnection.setRemoteDescription(data.offer);
          await flushIceQueue(peerConnection);
          const answer = await peerConnection.createAnswer();
          await peerConnection.setLocalDescription(answer);
          newSocket.emit('answer', { roomId, answer });
        } catch (err) {
          console.error('Offer handling failed:', err);
        }
      });

      newSocket.on('answer', async (data) => {
        try {
          await peerConnection.setRemoteDescription(data.answer);
          await flushIceQueue(peerConnection);
        } catch (err) {
          console.error('Answer handling failed:', err);
        }
      });

      newSocket.on('iceCandidate', async (data) => {
        if (!data?.candidate) return;
        if (peerConnection.remoteDescription) {
          try {
            await peerConnection.addIceCandidate(data.candidate);
          } catch (err) {
            console.warn('ICE add failed:', err.message);
          }
        } else {
          pendingIceRef.current.push(data.candidate);
        }
      });

      newSocket.on('callEnded', () => {
        endCallCleanup();
      });
    };

    initializeCall();

    return () => {
      active = false;
      cleanupMediaAndSockets();
    };
  }, [roomId, navigate]);

  const toggleMute = () => {
    if (!localStream) return;
    const audioTrack = localStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = !audioTrack.enabled;
      setIsMuted(!audioTrack.enabled);
    }
  };

  const toggleVideo = () => {
    if (!localStream) return;
    const videoTrack = localStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      setIsVideoOff(!videoTrack.enabled);
    }
  };

  const toggleLowDataAudioMode = () => {
    const nextAudioOnly = !audioOnlyMode;
    setAudioOnlyMode(nextAudioOnly);
    if (localStream) {
      localStream.getVideoTracks().forEach((track) => {
        track.enabled = !nextAudioOnly;
      });
      setIsVideoOff(nextAudioOnly);
    }
  };

  const copyRoomLink = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const endCall = async () => {
    try {
      const callId = localStorage.getItem('currentCallId');
      if (callId) {
        await videoCallAPI.endCall(callId);
        localStorage.removeItem('currentCallId');
      }
    } catch (error) {
      console.error('Error ending call:', error);
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
    }
    navigate(-1);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col">
      <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${isConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`}
          />
          <span className="font-semibold">
            {isConnected ? 'WebRTC Connected' : 'Waiting for participant in room'}
          </span>
          <span className="text-slate-400 font-mono hidden sm:inline">#{String(roomId).slice(0, 8)}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={toggleLowDataAudioMode}>
            <Wifi className="mr-1.5 h-3.5 w-3.5" />
            {audioOnlyMode ? 'Low-Data Audio On' : 'Switch Audio-Only'}
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs text-slate-900" onClick={copyRoomLink}>
            {copiedLink ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
            {copiedLink ? 'Copied' : 'Copy Link'}
          </Button>
        </div>
      </header>

      {mediaNotice && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200 text-center">
          {mediaNotice}
        </div>
      )}

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
        <Card className="relative bg-slate-900 border-slate-800">
          <CardContent className="p-0 h-full min-h-[280px]">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover rounded-lg"
            />
            {!isConnected && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900 rounded-lg text-center p-4">
                <p className="text-slate-200 font-medium">Waiting for the other participant to join...</p>
                <p className="text-xs text-slate-400 mt-1">
                  Share the room link or wait for incoming call acceptance.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="relative bg-slate-900 border-slate-800">
          <CardContent className="p-0 h-full min-h-[280px]">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover rounded-lg"
            />
            {isVideoOff && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/95 rounded-lg">
                <p className="text-slate-300 text-sm">
                  {audioOnlyMode ? 'Low-Data Audio-Only Active' : 'Camera Off'}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="p-5 bg-slate-900 border-t border-slate-800">
        <div className="flex justify-center space-x-4">
          <Button
            onClick={toggleMute}
            variant={isMuted ? 'destructive' : 'secondary'}
            size="lg"
            className="rounded-full w-12 h-12"
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </Button>

          <Button
            onClick={toggleVideo}
            variant={isVideoOff ? 'destructive' : 'secondary'}
            size="lg"
            className="rounded-full w-12 h-12"
            title={isVideoOff ? 'Camera On' : 'Camera Off'}
          >
            {isVideoOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
          </Button>

          <Button
            onClick={endCall}
            variant="destructive"
            size="lg"
            className="rounded-full w-12 h-12"
            title="End Call"
          >
            <Phone className="h-5 w-5" />
          </Button>
        </div>
      </div>
    </div>
  );
};

export default VideoCall;
