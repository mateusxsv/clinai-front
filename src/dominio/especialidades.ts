import {
  Baby,
  Brain,
  createLucideIcon,
  Droplet,
  Ear,
  Eye,
  Flower2,
  Heart,
  HeartHandshake,
  Stethoscope,
  Wind,
} from "lucide-react";

// Ícones próprios, no mesmo traço do Lucide.
// Ortopedia: articulação do joelho.
const Joelho = createLucideIcon("Joelho", [
  ["path", { d: "M9 2v5.5C7.5 8 6.5 9 6.5 10.3c0 1.9 2.7 2.3 5.5.7 2.8 1.6 5.5 1.2 5.5-.7 0-1.3-1-2.3-2.5-2.8V2", key: "femur" }],
  ["path", { d: "M9 22v-5.5c-1.5-.4-2.5-1.2-2.5-2.2 0-.8 1-1.3 2.5-1.3h6c1.5 0 2.5.5 2.5 1.3 0 1-1 1.8-2.5 2.2V22", key: "tibia" }],
]);
// Dermatologia: rosto com brilho de pele cuidada.
const Pele = createLucideIcon("Pele", [
  ["path", { d: "M13 3.05A9 9 0 1 0 20.95 11", key: "rosto" }],
  ["path", { d: "M8 11h.01", key: "olho1" }],
  ["path", { d: "M14 11h.01", key: "olho2" }],
  ["path", { d: "M8 15c1.8 1.7 4.2 1.7 6 0", key: "sorriso" }],
  ["path", { d: "M18.5 1.5c.5 2.5 1.5 3.5 4 4-2.5.5-3.5 1.5-4 4-.5-2.5-1.5-3.5-4-4 2.5-.5 3.5-1.5 4-4Z", key: "brilho" }],
]);
// Gastroenterologia: estômago.
const Estomago = createLucideIcon("Estomago", [
  ["path", { d: "M9 2v5c0 1.5 1.5 2 2.500 1 1-2.500 3-4 5-3.500 3 .5 4.500 3.500 4.500 6.500 0 5.500-4.500 9-9.500 9-3 0-5-1-5.500-1-1.500 0-1 2-1 3H2c0-4 .5-7 3.500-7 1.500 0 2.500 1 4 .5C11 15 10 13 8 12c-2-1-3-2.500-3-5V2", key: "estomago" }],
]);
// Reumatologia: mão com ponto de dor na articulação.
const Articulacao = createLucideIcon("Articulacao", [
  ["path", { d: "M18 11V6a2 2 0 0 0-4 0v5", key: "dedo1" }],
  ["path", { d: "M14 10V4a2 2 0 0 0-4 0v6", key: "dedo2" }],
  ["path", { d: "M10 10.5V6a2 2 0 0 0-4 0v8", key: "dedo3" }],
  ["path", { d: "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15", key: "palma" }],
  ["circle", { cx: "14", cy: "16", r: "1", fill: "currentColor", key: "foco" }],
  ["circle", { cx: "14", cy: "16", r: "3.5", key: "dor" }],
]);

// O nome precisa ser igual ao campo "especialidade" cadastrado no backend,
// porque o filtro de médicos compara o texto exato.
export const especialidades = [
  ["Clínica geral", Stethoscope],
  ["Cardiologia", Heart],
  ["Dermatologia", Pele],
  ["Endocrinologia", Droplet],
  ["Gastroenterologia", Estomago],
  ["Ginecologia", Flower2],
  ["Neurologia", Brain],
  ["Oftalmologia", Eye],
  ["Ortopedia", Joelho],
  ["Otorrinolaringologia", Ear],
  ["Pediatria", Baby],
  ["Pneumologia", Wind],
  ["Psiquiatria", HeartHandshake],
  ["Reumatologia", Articulacao],
] as const;
// teste