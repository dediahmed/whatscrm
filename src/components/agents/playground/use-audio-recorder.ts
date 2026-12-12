import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import type { ChatAttachment } from '@/lib/ai/types'
import {
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  formatTimer,
  readBlobAsBase64,
} from './types'

interface BrowserSpeechRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}

interface UseAudioRecorderArgs {
  sending: boolean
  hasConnectedProvider: boolean
  pendingCount: number
  onAttachAudio: (attachment: ChatAttachment, transcriptSnapshot: string) => void
  onOpenPopoverClear: () => void
}

export function useAudioRecorder({
  sending,
  hasConnectedProvider,
  pendingCount,
  onAttachAudio,
  onOpenPopoverClear,
}: UseAudioRecorderArgs) {
  const t = useTranslations('Agents.playground')

  const [audioMode, setAudioMode] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [liveTranscript, setLiveTranscript] = useState('')
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const recordTimerRef = useRef<number | null>(null)
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null)

  const stopRecordingTracks = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    speechRecRef.current?.stop()
    speechRecRef.current = null
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    mediaStreamRef.current = null
  }

  // Cleanup active mic streams/timers on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current)
      speechRecRef.current?.stop()
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  const startAudioRecording = async () => {
    if (audioMode || sending || !hasConnectedProvider) return
    if (pendingCount >= MAX_ATTACHMENTS) {
      toast.error(t('maxAttachmentsReached', { max: MAX_ATTACHMENTS }))
      return
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error(t('audioNotSupported'))
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      audioChunksRef.current = []
      setLiveTranscript('')
      setRecordingSeconds(0)
      setAudioMode(true)
      onOpenPopoverClear()

      const mimeCandidates = ['audio/webm', 'audio/mp4', 'audio/ogg']
      const supportedMime =
        typeof MediaRecorder !== 'undefined'
          ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
          : ''

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream)

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data)
        }
      }
      mediaRecorderRef.current = recorder
      recorder.start(250)

      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((sec) => sec + 1)
      }, 1000)

      // Optional live Web Speech transcript preview when supported
      const w = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition
      }
      const SpeechCtor = w.SpeechRecognition ?? w.webkitSpeechRecognition
      if (SpeechCtor) {
        try {
          const sr = new SpeechCtor()
          sr.continuous = true
          sr.interimResults = true
          sr.lang = 'en-US'
          sr.onresult = (ev) => {
            let txt = ''
            for (let i = 0; i < ev.results.length; i++) {
              txt += `${ev.results[i]?.[0]?.transcript ?? ''} `
            }
            setLiveTranscript(txt.trim())
          }
          sr.onerror = () => {}
          sr.start()
          speechRecRef.current = sr
        } catch {
          // Live transcript preview is best-effort only
        }
      }
    } catch {
      stopRecordingTracks()
      setAudioMode(false)
      toast.error(t('micPermissionDenied'))
    }
  }

  const cancelAudioRecording = () => {
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop()
      }
    } catch {
      // Ignore stop error on cancel
    }
    mediaRecorderRef.current = null
    audioChunksRef.current = []
    stopRecordingTracks()
    setAudioMode(false)
    setRecordingSeconds(0)
    setLiveTranscript('')
  }

  const attachAudioRecording = () => {
    const recorder = mediaRecorderRef.current
    if (!recorder) {
      cancelAudioRecording()
      return
    }

    const transcriptSnapshot = liveTranscript.trim()
    const elapsedSnapshot = recordingSeconds
    recorder.onstop = async () => {
      const mimeType = (recorder.mimeType || 'audio/webm')
        .split(';')[0]!
        .trim()
        .toLowerCase()
      const blob = new Blob(audioChunksRef.current, { type: mimeType })
      mediaRecorderRef.current = null
      audioChunksRef.current = []
      stopRecordingTracks()
      setAudioMode(false)
      setRecordingSeconds(0)
      setLiveTranscript('')

      if (blob.size === 0) return
      if (blob.size > MAX_FILE_BYTES) {
        toast.error(t('audioTooLarge'))
        return
      }
      try {
        const base64 = await readBlobAsBase64(blob)
        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
        onAttachAudio(
          {
            kind: 'audio',
            name: `voice-note-${formatTimer(elapsedSnapshot).replace(':', 'm')}s.${ext}`,
            mimeType,
            sizeBytes: blob.size,
            base64,
          },
          transcriptSnapshot,
        )
      } catch {
        toast.error(t('attachmentError'))
      }
    }

    if (recorder.state !== 'inactive') {
      recorder.stop()
    } else {
      cancelAudioRecording()
    }
  }

  return {
    audioMode,
    recordingSeconds,
    liveTranscript,
    startAudioRecording,
    cancelAudioRecording,
    attachAudioRecording,
  }
}
