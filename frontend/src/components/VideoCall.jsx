import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from './ui/Button';
import { Card, CardContent } from './ui/Card';
import { Mic, MicOff, Video, VideoOff, Phone } from 'lucide-react';
import { videoCallAPI, SOCKET_URL } from '../lib/api';
import io from 'socket.io-client';

const VideoCall = () => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [localStream, setLocalStream] = useState(null);
  const [, setRemoteStream] = useState(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isConnected, setIsConnected] = useState(false);

  const localVideoRef = useRef();
  const remoteVideoRef = useRef();
  const peerConnectionRef = useRef();
  const socketRef = useRef(null);
  const localStreamRef = useRef(null);

  useEffect(() => {
    const servers = {
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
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
      navigate(-1);
    };

    const initializeCall = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });

        localStreamRef.current = stream;
        setLocalStream(stream);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }

        const newSocket = io(SOCKET_URL, {
          transports: ['websocket', 'polling'],
        });
        socketRef.current = newSocket;

        const peerConnection = new RTCPeerConnection(servers);
        peerConnectionRef.current = peerConnection;

        stream.getTracks().forEach((track) => {
          peerConnection.addTrack(track, stream);
        });

        peerConnection.ontrack = (event) => {
          const [incomingStream] = event.streams;
          setRemoteStream(incomingStream);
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

        newSocket.emit('joinVideoRoom', roomId);

        newSocket.on('userJoined', async () => {
          const offer = await peerConnection.createOffer();
          await peerConnection.setLocalDescription(offer);
          newSocket.emit('offer', { roomId, offer });
        });

        newSocket.on('offer', async (data) => {
          await peerConnection.setRemoteDescription(data.offer);
          const answer = await peerConnection.createAnswer();
          await peerConnection.setLocalDescription(answer);
          newSocket.emit('answer', { roomId, answer });
        });

        newSocket.on('answer', async (data) => {
          await peerConnection.setRemoteDescription(data.answer);
        });

        newSocket.on('iceCandidate', async (data) => {
          await peerConnection.addIceCandidate(data.candidate);
        });

        newSocket.on('callEnded', () => {
          endCallCleanup();
        });
      } catch (error) {
        console.error('Error initializing call:', error);
        alert('Failed to access camera/microphone');
        navigate(-1);
      }
    };

    initializeCall();

    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
      }
    };
  }, [roomId, navigate]);

  const toggleMute = () => {
    if (localStream) {
      const audioTrack = localStream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setIsMuted(!audioTrack.enabled);
      }
    }
  };

  const toggleVideo = () => {
    if (localStream) {
      const videoTrack = localStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setIsVideoOff(!videoTrack.enabled);
      }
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

    navigate(-1);
  };

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col">
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
        <Card className="relative bg-gray-800 border-gray-700">
          <CardContent className="p-0 h-full min-h-[300px]">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover rounded-lg"
            />
            {!isConnected && (
              <div className="absolute inset-0 flex items-center justify-center bg-gray-800 rounded-lg">
                <p className="text-white">Waiting for other participant...</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="relative bg-gray-800 border-gray-700">
          <CardContent className="p-0 h-full min-h-[300px]">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover rounded-lg"
            />
            {isVideoOff && (
              <div className="absolute inset-0 flex items-center justify-center bg-gray-800 rounded-lg">
                <p className="text-white">Video Off</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="p-6 bg-gray-800 border-t border-gray-700">
        <div className="flex justify-center space-x-4">
          <Button
            onClick={toggleMute}
            variant={isMuted ? 'destructive' : 'secondary'}
            size="lg"
            className="rounded-full w-12 h-12"
          >
            {isMuted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </Button>

          <Button
            onClick={toggleVideo}
            variant={isVideoOff ? 'destructive' : 'secondary'}
            size="lg"
            className="rounded-full w-12 h-12"
          >
            {isVideoOff ? <VideoOff className="h-6 w-6" /> : <Video className="h-6 w-6" />}
          </Button>

          <Button
            onClick={endCall}
            variant="destructive"
            size="lg"
            className="rounded-full w-12 h-12"
          >
            <Phone className="h-6 w-6" />
          </Button>
        </div>
      </div>
    </div>
  );
};

export default VideoCall;
