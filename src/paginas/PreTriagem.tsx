import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Mic,
  Sparkles,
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
import { analisarPreTriagem, service } from "../servicos/api";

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

const tamanhoMaximoAudio = 4 * 1024 * 1024;

function blobEmBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler o áudio."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Não foi possível ler o áudio."));
        return;
      }
      resolve(reader.result.split(",", 2)[1] || "");
    };
    reader.readAsDataURL(blob);
  });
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
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [consent, setConsent] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [assessment, setAssessment] = useState<TriageAssessment>();
  const [specialties, setSpecialties] = useState<string[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const update = (key: keyof Report, value: string | number) =>
    setData((current) => ({ ...current, [key]: value }));

  const alternarSintoma = (sintoma: string) => {
    setData((current) => {
      const sintomas = current.symptoms || [];
      return {
        ...current,
        symptoms: sintomas.includes(sintoma)
          ? sintomas.filter((item) => item !== sintoma)
          : [...sintomas, sintoma],
      };
    });
  };

  const encerrarGravacao = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  const alternarGravacao = async () => {
    if (recording) {
      encerrarGravacao();
      return;
    }
    setAudioError("");
    setAudioBlob(null);
    setData((current) => ({
      ...current,
      audioTranscript: undefined,
      ...(current.audioTranscript && current.complaint === current.audioTranscript
        ? { complaint: "" }
        : {}),
    }));
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setAudioError("Este navegador não permite gravar áudio. Você ainda pode escrever seu relato.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mountedRef.current) {
          setRecording(false);
          setAudioError("Não foi possível concluir a gravação. Tente novamente ou escreva seu relato.");
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (!mountedRef.current) return;
        setRecording(false);
        if (blob.size > tamanhoMaximoAudio) {
          setAudioError("O áudio ficou maior que 4 MB. Grave um trecho mais curto.");
          return;
        }
        if (!blob.size) {
          setAudioError("Não recebemos áudio. Tente gravar novamente ou escreva seu relato.");
          return;
        }
        setAudioBlob(blob);
        setAudioError("");
      };
      recorder.start();
      setRecording(true);
      timerRef.current = window.setTimeout(encerrarGravacao, 60_000);
    } catch {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setAudioError("Não foi possível acessar o microfone. Confira a permissão do navegador ou escreva seu relato.");
    }
  };

  const continuarSemIA = () => {
    setAssessment(undefined);
    setReport(data);
    setStep(5);
  };

  const enviar = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step !== 4) {
      setStep(step + 1);
      return;
    }
    if (!consent) return;
    setAnalysisError("");
    setAnalyzing(true);
    try {
      const profissionais = await service.getDoctors().catch(() => []);
      const listaEspecialidades = [...new Set(
        profissionais.map((doctor) => doctor.specialty.trim()).filter(Boolean),
      )];
      setSpecialties(listaEspecialidades);
      const audio = audioBlob
        && !data.audioTranscript?.trim()
        ? {
            mimeType: (() => {
              const mimeType = audioBlob.type.split(";")[0].toLowerCase();
              return mimeType === "audio/mp4" ? "audio/m4a" : mimeType || "audio/webm";
            })(),
            data: await blobEmBase64(audioBlob),
          }
        : undefined;
      const resultado = await analisarPreTriagem({
        report: data,
        health: profile?.health,
        specialties: listaEspecialidades,
        audio,
      });
      const transcricao = resultado.transcription.trim();
      const reportAtualizado: Report = {
        ...data,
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
  const destinoMedicos = assessment?.specialty && specialties.includes(assessment.specialty)
    ? `/medicos?especialidade=${encodeURIComponent(assessment.specialty)}`
    : "/medicos";
  const orientarEmergencia = assessment?.callAmbulance || assessment?.urgency === "emergency";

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
                          required={!audioBlob}
                          minLength={audioBlob ? undefined : 5}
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
                              setData((current) => ({
                                ...current,
                                audioTranscript: value,
                                ...(current.complaint === current.audioTranscript
                                  ? { complaint: value }
                                  : {}),
                              }));
                            }}
                          />
                        </label>
                      )}
                      <div className="audio-control">
                        <Button secondary onClick={alternarGravacao}>
                          {recording ? <Square size={17} /> : <Mic size={18} />}
                          {recording ? "Encerrar gravação" : audioBlob ? "Gravar novamente" : "Gravar relato"}
                        </Button>
                        <span>
                          {recording
                            ? "Gravando… limite de 60 segundos"
                            : audioBlob
                              ? "Áudio pronto para análise"
                              : "O áudio será enviado somente se você autorizar a análise."}
                        </span>
                        {audioBlob && !recording && (
                          <Button secondary onClick={() => setAudioBlob(null)}>
                            Remover áudio
                          </Button>
                        )}
                      </div>
                      {audioError && <p className="error-message" role="alert">{audioError}</p>}
                    </div>
                  </div>
                  <div className="triage-details-grid">
                    <Field
                      label="Quando começou?"
                      required={!audioBlob}
                      value={data.onset}
                      onChange={(e) => update("onset", e.target.value)}
                    />
                    <Field
                      label="Onde sente o incômodo?"
                      required={!audioBlob}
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
                    onChange={(e) =>
                      setData((current) => ({
                        ...current,
                        pain: Number(e.target.value),
                        painProvided: true,
                      }))
                    }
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
                  <div className="notice ai-consent">
                    <Sparkles size={20} />
                    <div>
                      <strong>Análise de apoio com Gemini</strong>
                      <p>
                        Para analisar, o relato, o histórico de saúde e, se houver,
                        o áudio serão enviados ao Gemini (Google). O áudio não é
                        salvo pelo ClinAi. A resposta é uma sugestão, não um
                        diagnóstico nem substitui avaliação profissional.
                      </p>
                      <label className="consent-option">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                        />
                        <span>Autorizo o envio dessas informações para esta análise.</span>
                      </label>
                    </div>
                  </div>
                  {analysisError && (
                    <p className="error-message" role="alert">{analysisError}</p>
                  )}
                  <Button secondary onClick={() => setStep(2)}>
                    Editar respostas
                  </Button>
                  <Button type="submit" disabled={!consent || analyzing}>
                    {analyzing ? (
                      <><LoaderCircle className="spin" size={18} /> Analisando relato…</>
                    ) : (
                      "Analisar com IA"
                    )}
                  </Button>
                  <Button secondary onClick={continuarSemIA} disabled={analyzing}>
                    Continuar sem análise de IA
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
                        <p><strong>O que a IA entendeu:</strong> {assessment.summary}</p>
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
                      <Button secondary onClick={() => { setAssessment(undefined); setStep(2); }}>
                        Revisar respostas
                      </Button>
                      {!orientarEmergencia && (
                        <Forward to={destinoMedicos}>
                          {assessment.urgency === "same_day"
                            ? "Ver profissionais sugeridos"
                            : "Encontrar atendimento"}
                        </Forward>
                      )}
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
                <Button type="submit">
                  {step === 0
                    ? "Confirmar histórico e continuar"
                    : step === 1
                      ? "Não tenho esses sinais"
                      : "Continuar"}
                </Button>
              )}
              {step > 0 && step < 4 && (
                <Button secondary onClick={() => setStep(step - 1)}>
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
