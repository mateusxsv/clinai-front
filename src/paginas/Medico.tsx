import { useEffect, useRef, useState } from "react";
import { CalendarDays, Clock3, UserRound, CheckCircle2 } from "lucide-react";
import {
  Button,
  Card,
  ErrorMessage,
  Field,
  Forward,
  Page,
  Select,
  useAction,
} from "../componentes/interface";
import { service } from "../servicos/api";
import { useApp } from "../estado";
import type { Appointment, TriageAssessment } from "../dominio/tipos";
import { dateLabel, getTimes, nextDates } from "./Agendamento";
import { HealthSummary } from "./Autenticacao";
import { ReportSummary } from "./PreTriagem";
// Datas da agenda seguem o fuso de Recife (UTC−3), como o restante do portal.
function rotuloUrgencia(assessment: TriageAssessment) {
  if (assessment.callAmbulance || assessment.urgency === "emergency") return "Emergência sugerida";
  if (assessment.urgency === "same_day") return "Avaliação presencial hoje";
  if (assessment.urgency === "routine") return "Consulta agendada";
  return "Não foi possível estimar com segurança";
}

export function getNextAppointment(
  list: Appointment[],
  doctorId: string,
  now = Date.now(),
) {
  return list
    .filter((a) => a.doctorId === doctorId && a.status !== "cancelled")
    .map((appointment) => ({
      appointment,
      timestamp: Date.parse(`${appointment.date}T${appointment.time}-03:00`),
    }))
    .filter(({ timestamp }) => Number.isFinite(timestamp) && timestamp >= now)
    .sort((a, b) => a.timestamp - b.timestamp)[0]?.appointment;
}
export function DoctorAgenda() {
  const { profile } = useApp();
  const [list, setList] = useState<Appointment[]>([]);
  const [date, setDate] = useState(nextDates()[0]);
  const [selected, setSelected] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now);
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  const { busy, error, run } = useAction();
  const load = async () => {
    setLoading(true);
    try {
      setList(await service.getAppointments());
      setNow(Date.now());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void run(load);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (selected) summaryHeading.current?.focus();
  }, [selected]);
  const nextAppointment = getNextAppointment(list, profile!.id, now);
  const appointments = list
    .filter(
      (a) =>
        a.doctorId === profile!.id &&
        a.date === date &&
        a.status !== "cancelled",
    )
    .sort((a, b) => a.time.localeCompare(b.time));
  const detail = appointments.find((a) => a.id === selected);
  return (
    <Page title="Agenda do médico" subtitle={profile!.name}>
      <div className="agenda-toolbar">
        <Field
          label="Data da agenda"
          type="date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setSelected(undefined);
          }}
        />
        <Forward to="/disponibilidade">Editar disponibilidade</Forward>
      </div>
      <div className="stats">
        <Card>
          <strong>{appointments.length}</strong>
          <span>Consultas no dia</span>
        </Card>
        <Card>
          <strong>{appointments.filter((a) => a.report).length}</strong>
          <span>Relatos disponíveis</span>
        </Card>
        <Card>
          <strong>{appointments.filter((a) => a.reviewed).length}</strong>
          <span>Resumos revisados</span>
        </Card>
      </div>
      <section
        className="upcoming-appointments"
        aria-labelledby="next-appointment-title"
      >
        <div className="upcoming-header">
          <div>
            <span className="upcoming-label">PRÓXIMO ATENDIMENTO</span>
            <h2 id="next-appointment-title">
              Prepare-se para a próxima consulta
            </h2>
          </div>
          <CalendarDays size={32} aria-hidden="true" />
        </div>
        {loading ? (
          <p className="upcoming-empty" role="status">
            Buscando o próximo atendimento…
          </p>
        ) : error ? (
          <p className="upcoming-empty">
            Não foi possível consultar o próximo atendimento.
          </p>
        ) : nextAppointment ? (
          <div className="upcoming-item">
            <div className="upcoming-info">
              <div className="upcoming-detail">
                <CalendarDays size={18} aria-hidden="true" />
                <time dateTime={nextAppointment.date}>
                  {dateLabel(nextAppointment.date)}
                </time>
              </div>
              <div className="upcoming-detail">
                <Clock3 size={18} aria-hidden="true" />
                <span>{nextAppointment.time}</span>
              </div>
              <div className="upcoming-detail">
                <UserRound size={18} aria-hidden="true" />
                <span>{nextAppointment.patientName}</span>
              </div>
            </div>
            <button
              type="button"
              className="button upcoming-button"
              onClick={() => {
                setDate(nextAppointment.date);
                setSelected(nextAppointment.id);
              }}
            >
              Abrir resumo <span aria-hidden="true">→</span>
            </button>
          </div>
        ) : (
          <p className="upcoming-empty">Não há consultas futuras agendadas.</p>
        )}
      </section>
      <ErrorMessage message={error} />
      {error && (
        <Button secondary onClick={() => void run(load)}>
          Tentar novamente
        </Button>
      )}
      <div className="booking-grid">
        <div>
          {error ? null : loading ? (
            <p>Carregando agenda…</p>
          ) : appointments.length ? (
            appointments.map((a) => (
              <Card key={a.id}>
                <div className="appointment-top">
                  <strong className="time-label">{a.time}</strong>
                  <div>
                    <h2>{a.patientName}</h2>
                    <p>Consulta presencial</p>
                    <span className="status scheduled">
                      {a.reviewed
                        ? "Resumo revisado"
                        : a.report
                          ? "Pré-triagem disponível"
                          : "Histórico disponível"}
                    </span>
                  </div>
                </div>
                <Button secondary onClick={() => setSelected(a.id)}>
                  Abrir resumo do paciente
                </Button>
              </Card>
            ))
          ) : (
            <Card className="empty">
              <CalendarDays size={32} />
              <h2>Agenda livre</h2>
              <p>Nenhuma consulta para {dateLabel(date)}.</p>
            </Card>
          )}
        </div>
        {detail ? (
          <Card>
            <h2 ref={summaryHeading} tabIndex={-1}>
              Resumo de {detail.patientName}
            </h2>
            <p>
              {dateLabel(detail.date)} • {detail.time}
            </p>
            <h3>Histórico autodeclarado</h3>
            <HealthSummary health={detail.health} />
            <h3>Relato atual</h3>
            {detail.report ? (
              <ReportSummary report={detail.report} />
            ) : (
              <p>O paciente não preencheu a pré-triagem.</p>
            )}
            {detail.report?.triageAssessment && (
              <section className="triage-assessment">
                <h3>Sugestão automatizada da pré-triagem</h3>
                <p><strong>Resumo:</strong> {detail.report.triageAssessment.summary || "Não informado"}</p>
                {detail.report.triageAssessment.specialty && (
                  <p><strong>Especialidade sugerida:</strong> {detail.report.triageAssessment.specialty}</p>
                )}
                <p><strong>Próximo passo sugerido:</strong> {rotuloUrgencia(detail.report.triageAssessment)}</p>
                {detail.report.triageAssessment.reason && (
                  <p><strong>Motivo informado pela IA:</strong> {detail.report.triageAssessment.reason}</p>
                )}
                {detail.report.triageAssessment.callAmbulance && (
                  <p><strong>Alerta:</strong> a IA sugeriu ligar para o SAMU • 192.</p>
                )}
                <p className="notice">É uma sugestão automatizada baseada no relato; não é diagnóstico e precisa de avaliação clínica.</p>
              </section>
            )}
            <p className="notice">
              Pendente de avaliação clínica. Revisar não equivale a concluir o
              atendimento.
            </p>
            {detail.reviewed ? (
              <p className="success">
                <CheckCircle2 size={18} /> Resumo revisado
              </p>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await service.updateAppointment(detail.id, {
                      reviewed: true,
                    });
                    await load();
                  })
                }
              >
                Marcar resumo como revisado
              </Button>
            )}
          </Card>
        ) : (
          <Card className="empty">
            <h2>Resumo do paciente</h2>
            <p>
              Selecione uma consulta para ver o histórico e o relato antes do
              atendimento.
            </p>
          </Card>
        )}
      </div>
    </Page>
  );
}
export function AvailabilityPage() {
  const [date, setDate] = useState(nextDates()[0]);
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("12:00");
  const [duration, setDuration] = useState("30");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const { busy, error, run } = useAction();
  const value = { date, start, end, duration: Number(duration) };
  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError("");
    setSaved(false);
    service
      .getAvailability()
      .then((all) => {
        if (!current) return;
        const v = all.find((v) => v.date === date);
        setStart(v?.start || "08:00");
        setEnd(v?.end || "12:00");
        setDuration(String(v?.duration || 30));
      })
      .catch((e) => {
        if (current)
          setLoadError(
            e instanceof Error
              ? e.message
              : "Não foi possível carregar a disponibilidade.",
          );
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [date, retry]);
  return (
    <Page
      title="Disponibilidade"
      subtitle="Organize seus horários de atendimento"
      back="/medico"
      narrow
    >
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (loading || loadError || !getTimes(value).length) return;
              await service.saveAvailability(value);
              setSaved(true);
            });
          }}
        >
          <Field
            disabled={busy}
            label="Data"
            required
            type="date"
            min={new Date().toISOString().slice(0, 10)}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <fieldset
            disabled={busy || loading || !!loadError}
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          >
            <div className="two-fields">
              <Field
                label="Início do período"
                required
                type="time"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  setSaved(false);
                }}
              />
              <Field
                label="Fim do período"
                required
                type="time"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  setSaved(false);
                }}
              />
            </div>
            <Select
              label="Duração da consulta (minutos)"
              value={duration}
              onChange={(v) => {
                setDuration(v);
                setSaved(false);
              }}
              options={["15", "20", "30", "45", "60"]}
            />
          </fieldset>
          {loading && <p role="status">Carregando disponibilidade…</p>}
          <ErrorMessage message={loadError} />
          {loadError && (
            <Button type="button" onClick={() => setRetry((v) => v + 1)}>
              Tentar novamente
            </Button>
          )}
          <p>Horários já agendados permanecem reservados.</p>
          {start < end && (
            <div className="tags">
              {getTimes(value).map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
          <ErrorMessage message={error} />
          {saved && (
            <p className="success" role="status">
              Disponibilidade salva e atualizada no calendário de agendamento.
            </p>
          )}
          <Button
            type="submit"
            disabled={busy || loading || !!loadError || !getTimes(value).length}
          >
            {busy ? "Salvando…" : "Salvar disponibilidade"}
          </Button>
        </form>
      </Card>
    </Page>
  );
}
