/**
 * CVN Editor configuration constants.
 */

import { homedir } from "os";

export const CVN_BASE_URL = "https://editor.cvn.fecyt.es";
export const CVN_EDITOR_URL = `${CVN_BASE_URL}/editor/cvn.html?locale=spa`;
export const CVN_RPC_BASE = `${CVN_BASE_URL}/editor/gwtappbase`;

// GWT-RPC shared constants (captured from browser)
export const GWT = {
  MODULE_BASE: `${CVN_RPC_BASE}/`,
  CONTENT_TYPE: "text/x-gwt-rpc; charset=UTF-8",

  // Strong-name hashes for each service (captured from browser traffic)
  STRONG_NAMES: {
    LoginService: "61209EFFE17D3CFB210BBC97B335D25C",
    EditControlService: "D0C552E0CC6DA7B4B5A359EC42C6C364",
    MenuControlService: "B47174A943A97BF03DD332F3A3AC9F2C",
    DataGridControlService: "A83BA58D7E432EA393954A6E3BC84CA1",
  },

  // Fully-qualified service interface names
  SERVICES: {
    LoginService:
      "es.fecyt.cvn.editor.presentacion.autentificacion.client.LoginService",
    EditControlService:
      "es.fecyt.cvn.editor.presentacion.EditControl.client.EditControlService",
    MenuControlService:
      "es.fecyt.cvn.editor.presentacion.menuControl.client.MenuControlService",
    DataGridControlService:
      "es.fecyt.cvn.editor.presentacion.DataGridControl.client.DataGridControlService",
  },

  // GWT permutation hash (changes per deployment)
  PERMUTATION: "428E8FB11D015463204FC804AFC750C8",
};

// CVN section hash codes (URL fragments)
export const SECTIONS = {
  IDENTIFICACION: "IDENTIFICACION",
  SITUACION_PROFESIONAL: "SITUACION_PROFESIONAL",
  FORMACION_ACADEMICA: "FORMACION_ACADEMICA_RECIBIDA",
  ACTIVIDAD_DOCENTE: "ACTIVIDAD_DOCENTE",
  EXPERIENCIA_CIENTIFICA: "EXPERIENCIA_PROFESIONAL",
  ACTIVIDAD_CIENTIFICA: "ACTIVIDAD_CIENTIFICA_Y_TECNOLOGICA",
};

// Cookie names used by CVN editor for session auth
export const SESSION_COOKIE_NAME = "CVN_NODE";
export const JSESSION_COOKIE_NAME = "JSESSIONID";

// Env var names
export const ENV = {
  COOKIE: "CVN_NODE", // CVN_NODE cookie value (matches actual cookie name)
  JSESSION_COOKIE: "CVN_JSESSIONID", // JSESSIONID cookie value (HttpOnly, must be copied manually)
  HEADLESS: "CVN_HEADLESS",
  SLOW_MO: "CVN_SLOW_MO",
};

// Cookie cache populated by the companion Chrome extension
export const COOKIE_CACHE_FILE = `${homedir()}/.cvn-cli/cookies.json`;
