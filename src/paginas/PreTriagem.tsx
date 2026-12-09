import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Mic,
  Square,
} from "lucide-react";
import {
  Button,
  Card,
  Field,
  Forward,
  Page,
  Select,
} from "../componentes/interface";
import { useApp } from "../estado";
import { HealthSummary } from "./Autenticacao";
import type { Report, TriageAssessment } from "../dominio/tipos";
import {
  analisarPreTriagem,
  criarTicketTranscricao,
  enderecoWebSocketTranscricao,
} from "../servicos/api";

const opcoesSintomas = [
  "Dor de cabeça",
  "Tontura",
  "Febre",
  "Tosse",
  "Falta de ar",
  "Dor no peito",
  "Enjoo ou vômito",
  "Dor abdominal",
  "Dor nas costas",
  "Fraqueza ou formigamento",
  "Alteração na fala ou visão",
  "Lesão ou trauma",
];

const codigoAudioWorklet = `
class ClinAiPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.position = 0;
    this.frame = new Int16Array(320);
    this.framePosition = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels || !channels.length) return true;
    const length = channels[0].length;
    while (this.position < length) {
      const index = Math.floor(this.position);
      const next = Math.min(index + 1, length - 1);
      let sample = 0;
      for (const channel of channels) {
        sample += channel[index] + (channel[next] - channel[index]) * (this.position - index);
      }
      sample /= channels.length;
      sample = Math.max(-1, Math.min(1, sample));
      this.frame[this.framePosition++] = sample < 0 ? sample * 32768 : sample * 32767;
      this.position += this.ratio;
      if (this.framePosition === this.frame.length) {
        const frame = this.frame;
        this.port.postMessage(frame.buffer, [frame.buffer]);
        this.frame = new Int16Array(320);
        this.framePosition = 0;
      }
    }
    this.position -= length;
    return true;
  }
}
registerProcessor("clinai-pcm-processor", ClinAiPcmProcessor);
`;

function juntarTrechos(anterior: string, proximo: string) {
  const parte = proximo.trim();
  if (!parte) return anterior;
  if (!anterior) return parte;
  return `${anterior}${/^[.,!?;:]/.test(parte) ? "" : " "}${parte}`;
}

function textoUrgencia(assessment: TriageAssessment) {
  if (assessment.callAmbulance || assessment.urgency === "emergency") {
    return "Procure uma emergência agora. Se houver risco no deslocamento, piora rápida ou dificuldade para chegar com segurança, ligue para o SAMU • 192.";
  }
  if (assessment.urgency === "same_day") {
    return "A sugestão é buscar atendimento presencial ainda hoje, em uma UPA ou serviço de urgência. Se o quadro piorar, ligue para o SAMU • 192.";
  }
  if (assessment.urgency === "routine") {
    return "Com as informações disponíveis, a sugestão é agendar uma avaliação com um profissional da especialidade indicada.";
  }
  return "A IA não conseguiu estimar com segurança a urgência. Converse com um profissional de saúde; se os sintomas forem intensos, piorarem ou surgir um sinal de alerta, procure uma emergência ou ligue 192.";
}

export function ReportSummary({ report }: { report: Report }) {
  const items: Record<string, string | number | undefined> = {
    Incômodo: report.complaint,
    Sintomas: report.symptoms?.join(", "),
    Início: report.onset,
    Local: report.location,
    Evolução: report.evolution,
    Intensidade: report.painProvided || report.pain > 0
      ? `${report.pain}/10`
      : "Não informado",
    "Outros sintomas": report.other,
    "Medicamento para o incômodo": report.medication,
    Gestação: report.pregnancy,
  };
  if (report.audioTranscript && report.audioTranscript !== report.complaint) {
    items["Complemento do áudio"] = report.audioTranscript;
  }
  return (
    <dl className="summary">
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v || "Não informado"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Triage() {
  const { profile, setReport, report } = useApp();
  const [step, setStep] = useState(0);
  const [urgent, setUrgent] = useState(false);
  const [data, setData] = useState<Report>(
    report || {
      complaint: "",
      onset: "",
      location: "",
      evolution: "Não informado",
      pain: 0,
      painProvided: false,
      other: "",
      medication: "",
      pregnancy: "Não informado",
      symptoms: [],
    },
  );
  const [recording, setRecording] = useState(false);
  const [startingTranscription, setStartingTranscription] = useState(false);
  const [finishingTranscription, setFinishingTranscription] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [assessment, setAssessment] = useState<TriageAssessment>();
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const audioWorkletRef = useRef<AudioWorkletNode | null>(null);
  const audioSocketRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);
  const recordingRef = useRef(false);
  const startingRef = useRef(false);
  const transcriptionCompleteRef = useRef(false);
  const finalTranscriptRef = useRef("");
  const autoComplaintRef = useRef(
    report?.audioTranscript && report.complaint === report.audioTranscript
      ? report.audioTranscript
      : "",
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      recordingRef.current = false;
      audioWorkletRef.current?.disconnect();
      audioSourceRef.current?.disconnect();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
      }
      audioSocketRef.current?.close();
    };
  }, []);

  const update = (key: keyof Report, value: string | number) => {
    if (key === "complaint" && value !== autoComplaintRef.current) {
      autoComplaintRef.current = "";
    }
    setAssessment(undefined);
    setReport(undefined);
    setData((current) => ({ ...current, [key]: value, triageAssessment: undefined }));
  };

  const alternarSintoma = (sintoma: string) => {
    setAssessment(undefined);
    setReport(undefined);
    setData((current) => {
      const sintomas = current.symptoms || [];
      return {
        ...current,
        triageAssessment: undefined,
        symptoms: sintomas.includes(sintoma)
          ? sintomas.filter((item) => item !== sintoma)
          : [...sintomas, sintoma],
      };
    });
  };

  const liberarMicrofone = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    recordingRef.current = false;
    audioWorkletRef.current?.disconnect();
    audioWorkletRef.current = null;
    audioSourceRef.current?.disconnect();
    audioSourceRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context && context.state !== "closed") void context.close();
  };

  const encerrarGravacao = () => {
    if (!recordingRef.current) return;
    liberarMicrofone();
    setRecording(false);
    setFinishingTranscription(true);
    const socket = audioSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setFinishingTranscription(false);
      setAudioError("A conexão com a transcrição foi encerrada. Confira o texto reconhecido ou tente gravar novamente.");
      return;
    }
    try {
      socket.send(JSON.stringify({ type: "stop" }));
    } catch {
      setFinishingTranscription(false);
      setAudioError("A transcrição foi interrompida. Confira o texto reconhecido ou tente gravar novamente.");
    }
  };

  const alternarGravacao = async () => {
    if (recording) {
      encerrarGravacao();
      return;
    }
    if (startingTranscription || finishingTranscription) return;
    setAudioError("");
    setStartingTranscription(true);
    startingRef.current = true;
    setAssessment(undefined);
    setReport(undefined);
    transcriptionCompleteRef.current = false;
    finalTranscriptRef.current = "";
    autoComplaintRef.current = "";
    setData((current) => ({
      ...current,
      triageAssessment: undefined,
      audioTranscript: undefined,
      ...(current.audioTranscript && current.complaint === current.audioTranscript
        ? { complaint: "" }
        : {}),
    }));
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || typeof AudioWorkletNode === "undefined") {
      setStartingTranscription(false);
      startingRef.current = false;
      setAudioError("Este navegador não oferece transcrição ao vivo. Você ainda pode escrever seu relato.");
      return;
    }

    let socket: WebSocket | undefined;
    let finalizado = false;
    const concluir = (erro?: string) => {
      if (finalizado) return;
      finalizado = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      liberarMicrofone();
      startingRef.current = false;
      if (mountedRef.current) {
        setStartingTranscription(false);
        setRecording(false);
        setFinishingTranscription(false);
        if (erro) setAudioError(erro);
      }
      if (audioSocketRef.current === socket) audioSocketRef.current = null;
      if (socket?.readyState === WebSocket.OPEN && erro) socket.close();
    };

    try {
      const context = new AudioContext();
      audioContextRef.current = context;
      const resumed = context.resume();
      void resumed.catch(() => undefined);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const ticket = await criarTicketTranscricao();
      if (!mountedRef.current) return;
      const moduleUrl = URL.createObjectURL(new Blob([codigoAudioWorklet], { type: "text/javascript" }));
      try {
        await context.audioWorklet.addModule(moduleUrl);
      } finally {
        URL.revokeObjectURL(moduleUrl);
      }
      await resumed;
      const source = context.createMediaStreamSource(stream);
      audioSourceRef.current = source;
      const worklet = new AudioWorkletNode(context, "clinai-pcm-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      audioWorkletRef.current = worklet;
      const silencio = context.createGain();
      silencio.gain.value = 0;
      worklet.connect(silencio).connect(context.destination);
      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        const activeSocket = audioSocketRef.current;
        if (recordingRef.current && activeSocket?.readyState === WebSocket.OPEN) {
          activeSocket.send(event.data);
        }
      };

      socket = new WebSocket(enderecoWebSocketTranscricao());
      audioSocketRef.current = socket;
      timerRef.current = window.setTimeout(() => {
        concluir("O serviço de transcrição demorou para iniciar. Tente novamente ou escreva seu relato.");
      }, 45000);
      socket.onopen = () => socket?.send(JSON.stringify({ ticket: ticket.ticket }));
      socket.onmessage = (event) => {
        let message: { type?: string; text?: string; final?: boolean; message?: string };
        try {
          message = JSON.parse(String(event.data));
        } catch {
          concluir("O serviço retornou uma resposta inválida. Tente gravar novamente.");
          return;
        }
        if (message.type === "ready") {
          if (timerRef.current) window.clearTimeout(timerRef.current);
          startingRef.current = false;
          recordingRef.current = true;
          if (mountedRef.current) {
            setStartingTranscription(false);
            setRecording(true);
          }
          try {
            source.connect(worklet);
          } catch {
            concluir("Não foi possível iniciar a captura de áudio. Confira o microfone ou escreva seu relato.");
            return;
          }
          timerRef.current = window.setTimeout(encerrarGravacao, 60000);
          return;
        }
        if (message.type === "transcript" && message.text) {
          if (message.final) finalTranscriptRef.current = juntarTrechos(finalTranscriptRef.current, message.text);
          const transcript = message.final
            ? finalTranscriptRef.current
            : juntarTrechos(finalTranscriptRef.current, message.text);
          if (mountedRef.current) {
            setData((current) => {
              const atualizarQueixa = !current.complaint.trim() || current.complaint === autoComplaintRef.current;
              if (atualizarQueixa) autoComplaintRef.current = transcript;
              return {
                ...current,
                audioTranscript: transcript,
                ...(atualizarQueixa ? { complaint: transcript } : {}),
              };
            });
          }
          return;
        }
        if (message.type === "complete") {
          transcriptionCompleteRef.current = true;
          concluir();
          return;
        }
        if (message.type === "error") {
          concluir(message.message || "A transcrição foi interrompida. Você ainda pode escrever seu relato.");
        }
      };
      socket.onerror = () => concluir("Não foi possível conectar ao serviço de transcrição. Você ainda pode escrever seu relato.");
      socket.onclose = () => {
        if (!transcriptionCompleteRef.current && !finalizado) {
          concluir("A conexão com a transcrição foi encerrada. Confira o texto reconhecido ou tente novamente.");
        }
      };
    } catch {
      concluir("Não foi possível iniciar a transcrição. Confira a permissão do microfone ou escreva seu relato.");
    }
  };

  const enviar = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (recordingRef.current || startingRef.current || finishingTranscription) {
      setAudioError("Encerre a transcrição antes de continuar.");
      setStep(2);
      return;
    }
    if (step !== 4) {
      setStep(step + 1);
      return;
    }
    setAnalysisError("");
    setAnalyzing(true);
    setAssessment(undefined);
    try {
      const resultado = await analisarPreTriagem({
        report: data,
        health: profile?.health,
      });
      const transcricao = resultado.transcription.trim();
      const reportAtualizado: Report = {
        ...data,
        triageAssessment: resultado,
        ...(transcricao ? { audioTranscript: transcricao } : {}),
        ...(transcricao && !data.complaint.trim() ? { complaint: transcricao } : {}),
      };
      setAssessment(resultado);
      setData(reportAtualizado);
      setReport(reportAtualizado);
      setStep(5);
    } catch (error) {
      setAnalysisError(
        error instanceof Error
          ? error.message
          : "Não foi possível analisar o relato agora.",
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const etapa = [
    "Antes de começar",
    "Como você está agora?",
    "O que você sente?",
    "Mais alguns detalhes",
    "Revise seu relato",
    "Seu próximo passo",
  ];
  const destinoMedicos = assessment?.specialty
    ? `/medicos?especialidade=${encodeURIComponent(assessment.specialty)}`
    : "/medicos";
  const orientarEmergencia = assessment?.callAmbulance || assessment?.urgency === "emergency";
  const temRelato = data.complaint.trim().length >= 5
    || Boolean(data.audioTranscript?.trim())
    || Boolean(data.symptoms?.length);

  return (
    <Page
      title={urgent ? "Procure ajuda agora" : etapa[step]}
      subtitle={
        urgent
          ? "Sinais de alerta"
          : step < 5
            ? "Pré-triagem • seu relato para o profissional"
            : "Sugestão automatizada • pendente de avaliação profissional"
      }
      back="/inicio"
      narrow={urgent || step !== 2}
      wide={!urgent && step === 2}
    >
      {urgent ? (
        <Card className="urgent">
          <AlertTriangle size={36} />
          <h2>Não aguarde um agendamento.</h2>
          <p>
            Se você apresenta um dos sinais de alerta, procure atendimento de
            urgência ou ligue para o SAMU.
          </p>
          <a className="button" href="tel:192">
            Ligar para o SAMU • 192
          </a>
          <Button secondary onClick={() => setUrgent(false)}>
            Voltar aos sinais de alerta
          </Button>
        </Card>
      ) : (
        <>
          <div className="progress">
            <span style={{ width: `${((step + 1) / 6) * 100}%` }} />
          </div>
          <Card className="triage-form-card">
            <form onSubmit={enviar}>
              {step === 0 && (
                <>
                  <h2>Já sabemos sobre você</h2>
                  <HealthSummary health={profile!.health} />
                  <Link className="text-link" to="/historico">
                    Alguma informação mudou? Atualizar histórico
                  </Link>
                </>
              )}
              {step === 1 && (
                <>
                  <h2>Você apresenta algum destes sinais agora?</h2>
                  <div className="notice warning">
                    <AlertTriangle />
                    <ul>
                      <li>Falta de ar intensa</li>
                      <li>Dor forte no peito de início súbito</li>
                      <li>Desmaio ou perda de consciência</li>
                      <li>Convulsão, intoxicação ou envenenamento</li>
                      <li>
                        Dificuldade súbita para falar, perda de força de um lado
                        ou alteração repentina da visão
                      </li>
                    </ul>
                  </div>
                  <Button secondary onClick={() => setUrgent(true)}>
                    Sim, tenho um desses sinais
                  </Button>
                  <p>Esta verificação não descarta uma emergência.</p>
                </>
              )}
              {step === 2 && (
                <>
                  <h2>Conte o que você está sentindo</h2>
                  <p>Você pode marcar mais de uma opção, escrever ou gravar um relato.</p>
                  <div className="triage-intake-grid">
                    <fieldset className="symptom-picker">
                      <legend>Sintomas que se aplicam</legend>
                      <div className="symptom-options">
                        {opcoesSintomas.map((sintoma) => (
                          <label className="symptom-option" key={sintoma}>
                            <input
                              type="checkbox"
                              checked={(data.symptoms || []).includes(sintoma)}
                              onChange={() => alternarSintoma(sintoma)}
                            />
                            <span>{sintoma}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <div className="triage-report-fields">
                      <label className="field">
                        <span>Descreva o principal incômodo</span>
                        <textarea
                          required={!temRelato}
                          minLength={temRelato ? undefined : 5}
                          rows={3}
                          value={data.complaint}
                          onChange={(e) => update("complaint", e.target.value)}
                          placeholder="Conte com suas palavras o que está sentindo"
                        />
                      </label>
                      {data.audioTranscript && (
                        <label className="field">
                          <span>Transcrição do áudio (confira e corrija, se necessário)</span>
                          <textarea
                            rows={3}
                            value={data.audioTranscript}
                            onChange={(e) => {
                              const value = e.target.value;
                              const transcricaoAutomaticaAnterior = autoComplaintRef.current;
                              setAssessment(undefined);
                              setReport(undefined);
                              setData((current) => ({
                                ...current,
                                audioTranscript: value,
                                triageAssessment: undefined,
                                ...(current.complaint === transcricaoAutomaticaAnterior
                                  ? { complaint: value }
                                  : {}),
                              }));
                              if (transcricaoAutomaticaAnterior) autoComplaintRef.current = value;
                            }}
                          />
                        </label>
                      )}
                      <div className="audio-control">
                        <Button secondary onClick={alternarGravacao} disabled={startingTranscription || finishingTranscription}>
                          {startingTranscription || finishingTranscription
                            ? <LoaderCircle className="spin" size={18} />
                            : recording
                              ? <Square size={17} />
                              : <Mic size={18} />}
                          {startingTranscription
                            ? "Conectando à transcrição…"
                            : finishingTranscription
                              ? "Finalizando texto…"
                              : recording
                                ? "Encerrar gravação"
                                : data.audioTranscript
                                  ? "Gravar novamente"
                                  : "Gravar relato"}
                        </Button>
                        <span>
                          {recording ? "Transcrição ao vivo • limite de 60 segundos" : "O áudio é transmitido ao Gemini (Google) para transcrição. O ClinAi envia apenas o texto transcrito para análise e não salva o áudio bruto."}
                        </span>
                      </div>
                      {audioError && <p className="error-message" role="alert">{audioError}</p>}
                    </div>
                  </div>
                  <div className="triage-details-grid">
                    <Field
                      label="Quando começou?"
                      required={!temRelato}
                      value={data.onset}
                      onChange={(e) => update("onset", e.target.value)}
                    />
                    <Field
                      label="Onde sente o incômodo?"
                      required={!temRelato}
                      value={data.location}
                      onChange={(e) => update("location", e.target.value)}
                    />
                    <Select
                      label="Como está evoluindo?"
                      value={data.evolution}
                      options={[
                        "Não informado",
                        "Continua igual",
                        "Está melhorando",
                        "Está piorando",
                        "Não sei",
                      ]}
                      onChange={(v) => update("evolution", v)}
                    />
                  </div>
                </>
              )}
              {step === 3 && (
                <>
                  <Field
                    label={`Intensidade da dor: ${data.painProvided ? `${data.pain} de 10` : "não informada"}`}
                    type="range"
                    min={0}
                    max={10}
                    value={data.pain}
                    onChange={(e) => {
                      setAssessment(undefined);
                      setReport(undefined);
                      setData((current) => ({
                        ...current,
                        pain: Number(e.target.value),
                        painProvided: true,
                        triageAssessment: undefined,
                      }));
                    }}
                  />
                  <Field
                    label="Há outros sintomas ou lesão recente?"
                    value={data.other}
                    onChange={(e) => update("other", e.target.value)}
                  />
                  <Field
                    label="Tomou algo para este incômodo?"
                    value={data.medication}
                    onChange={(e) => update("medication", e.target.value)}
                  />
                  <Select
                    label="Gestação atual ou possível?"
                    value={data.pregnancy}
                    options={[
                      "Não informado",
                      "Sim",
                      "Não",
                      "Não sei",
                      "Não se aplica",
                    ]}
                    onChange={(v) => update("pregnancy", v)}
                  />
                </>
              )}
              {step === 4 && (
                <>
                  <ReportSummary report={data} />
                  <p>Confira antes de compartilhar com o profissional.</p>
                  <div className="notice">
                    <p>
                      O áudio é transmitido ao Gemini (Google) para transcrição
                      em tempo real. Para a análise, o ClinAi envia somente o
                      texto transcrito, suas respostas e o histórico de saúde;
                      o áudio bruto não é salvo pelo ClinAi. A resposta é uma
                      sugestão, não um diagnóstico nem substitui avaliação profissional.
                    </p>
                  </div>
                  {analysisError && (
                    <p className="error-message" role="alert">{analysisError}</p>
                  )}
                  <Button secondary onClick={() => {
                    setAssessment(undefined);
                    setData((current) => ({ ...current, triageAssessment: undefined }));
                    setReport(undefined);
                    setStep(2);
                  }}>
                    Editar respostas
                  </Button>
                  <Button type="submit" disabled={analyzing}>
                    {analyzing ? (
                      <><LoaderCircle className="spin" size={18} /> Preparando orientação…</>
                    ) : (
                      "Continuar"
                    )}
                  </Button>
                </>
              )}
              {step === 5 && (
                <>
                  {assessment ? (
                    <>
                      <CheckCircle2 className="success-icon" />
                      <h2>Pré-triagem concluída</h2>
                      <div className={`triage-assessment ${orientarEmergencia ? "critical" : ""}`}>
                        <p><strong>Resumo do relato:</strong> {assessment.summary}</p>
                        <p><strong>Próximo passo sugerido:</strong> {textoUrgencia(assessment)}</p>
                        {assessment.reason && <p><strong>Motivo:</strong> {assessment.reason}</p>}
                        {assessment.specialty && (
                          <p><strong>Especialidade sugerida:</strong> {assessment.specialty}</p>
                        )}
                        {assessment.transcription && (
                          <div className="transcription">
                            <strong>Relato reconhecido do áudio</strong>
                            <p>{assessment.transcription}</p>
                            <small>Confira e corrija o texto na etapa anterior, se necessário.</small>
                          </div>
                        )}
                        {assessment.callAmbulance && (
                          <a className="button emergency-call" href="tel:192">
                            Ligar para o SAMU • 192
                          </a>
                        )}
                      </div>
                      <p className="notice">
                        A IA não faz diagnóstico. Um profissional deve avaliar o
                        quadro e confirmar qualquer encaminhamento.
                      </p>
                      <ReportSummary report={data} />
                      <Button secondary onClick={() => {
                        setAssessment(undefined);
                        setData((current) => ({ ...current, triageAssessment: undefined }));
                        setReport(undefined);
                        setStep(2);
                      }}>
                        Revisar respostas
                      </Button>
                      <Forward to={destinoMedicos}>
                        {orientarEmergencia
                          ? "Mesmo assim, escolher um médico"
                          : assessment.urgency === "same_day"
                            ? "Ver profissionais sugeridos"
                            : "Encontrar atendimento"}
                      </Forward>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="success-icon" />
                      <h2>Seu relato está organizado</h2>
                      <p>
                        Seu relato será enviado com o histórico ao confirmar um
                        agendamento. Até lá, ele permanece somente nesta página.
                      </p>
                      <p className="notice">
                        A pré-triagem não realiza diagnóstico nem classificação
                        automática de risco. A avaliação será feita por um
                        profissional.
                      </p>
                      <ReportSummary report={data} />
                      <Forward to="/medicos">Encontrar atendimento</Forward>
                    </>
                  )}
                </>
              )}
              {step < 4 && (
                <Button type="submit" disabled={recording || startingTranscription || finishingTranscription}>
                  {step === 0
                    ? "Confirmar histórico e continuar"
                    : step === 1
                      ? "Não tenho esses sinais"
                      : "Continuar"}
                </Button>
              )}
              {step > 0 && step < 4 && (
                <Button secondary disabled={recording || startingTranscription || finishingTranscription} onClick={() => setStep(step - 1)}>
                  Voltar à etapa anterior
                </Button>
              )}
            </form>
          </Card>
        </>
      )}
    </Page>
  );
}
