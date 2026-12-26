import { LiveCallStage } from './LiveCallStage';
import { LiveCallTranscriptPanel } from './LiveCallTranscriptPanel';
import { LiveLatencyHud } from './LiveLatencyHud';
import { useLiveCallSession } from './useLiveCallSession';
import type { LiveCallViewProps } from './liveCallTypes';

export function LiveCallView(props: LiveCallViewProps) {
  const { profile, topic, roleplay, onChangeSpeed, onContinueInChat } = props;
  const {
    callState,
    turnState,
    muted,
    duration,
    transcript,
    liveUserCaption,
    streamingMaxText,
    errorMsg,
    manualText,
    setManualText,
    engineLabel,
    lastLatencyMs,
    inCall,
    conversationTitle,
    startCall,
    startTurnTakingFallback,
    handleEndCall,
    handleToggleMute,
    handleFinishTurn,
    handleInterrupt,
    startFallbackListening,
    handleContinueInChatClick,
    handleSendManual,
  } = useLiveCallSession(props);

  return (
    <div className="min-h-[calc(100vh-8.5rem)] md:min-h-[calc(100vh-3rem)] rounded-3xl border border-white/10 bg-[#0A0C11] overflow-hidden flex flex-col">
      {profile.developerLatencyHud && <LiveLatencyHud />}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
      <LiveCallStage
        profile={profile}
        topic={topic}
        roleplay={roleplay}
        conversationTitle={roleplay?.title || topic?.title || conversationTitle}
        engineLabel={engineLabel}
        lastLatencyMs={lastLatencyMs}
        onChangeSpeed={onChangeSpeed}
        duration={duration}
        callState={callState}
        turnState={turnState}
        muted={muted}
        inCall={inCall}
        errorMsg={errorMsg}
        onStartCall={() => void startCall()}
        onStartFallback={(reason) => { void startTurnTakingFallback(reason); }}
        onCancelCall={() => handleEndCall(false)}
        onToggleMute={handleToggleMute}
        onFinishTurn={handleFinishTurn}
        onInterrupt={handleInterrupt}
        onFallbackListen={startFallbackListening}
        onEndCall={() => handleEndCall(true)}
      />
      <LiveCallTranscriptPanel
        transcript={transcript}
        streamingMaxText={streamingMaxText}
        liveUserCaption={liveUserCaption}
        profile={profile}
        inCall={inCall}
        canContinueInChat={Boolean(onContinueInChat)}
        handleContinueInChatClick={handleContinueInChatClick}
        handleSendManual={handleSendManual}
        manualText={manualText}
        onManualTextChange={setManualText}
      />
      </div>
    </div>
  );
}
