// Labels follow the host's locale: German for de-*, English otherwise.

const EN = {
  via: "via ddev-mcp",
  refresh: "Refresh",
  refreshing: "Refreshing…",
  waiting: "Waiting for the result…",
  search: "Search…",
  all: "All",
  noRows: "No matching rows.",
  stack: "Stack trace",
  details: "Details",
  projects: "DDEV projects",
  project: "DDEV project",
  services: "Services",
  noProjects: "No DDEV projects.",
  started: "started",
  stopped: "stopped",
  restarted: "restarted",
  failedTo: "failed",
  projectWord: "Project",
  time: "Time",
  duration: "Duration",
  result: "Result",
  success: "Success",
  failure: "Error",
  url: "URL",
  of: "of",
  refreshFailed: "Refresh failed",
  running: "running",
  /** Column, filter and table titles (English keys). */
  words: {} as Record<string, string>,
};

export type Labels = typeof EN;

const DE: Labels = {
  via: "via ddev-mcp",
  refresh: "Aktualisieren",
  refreshing: "Aktualisiere…",
  waiting: "Warte auf das Ergebnis…",
  search: "Suchen…",
  all: "Alle",
  noRows: "Keine passenden Zeilen.",
  stack: "Stacktrace",
  details: "Details",
  projects: "DDEV-Projekte",
  project: "DDEV-Projekt",
  services: "Dienste",
  noProjects: "Keine DDEV-Projekte.",
  started: "gestartet",
  stopped: "gestoppt",
  restarted: "neu gestartet",
  failedTo: "fehlgeschlagen",
  projectWord: "Projekt",
  time: "Uhrzeit",
  duration: "Dauer",
  result: "Ergebnis",
  success: "Erfolg",
  failure: "Fehler",
  url: "URL",
  of: "von",
  refreshFailed: "Aktualisieren fehlgeschlagen",
  running: "laufen",
  words: {
    Routes: "Routen",
    Migrations: "Migrationen",
    Services: "Dienste",
    "Failed jobs": "Fehlgeschlagene Jobs",
    Method: "Methode",
    Action: "Aktion",
    Message: "Meldung",
    Count: "Anzahl",
    "Last seen": "Zuletzt",
    Service: "Dienst",
    Created: "Erstellt",
    Connection: "Verbindung",
    "Failed at": "Fehlgeschlagen am",
    ran: "gelaufen",
    pending: "offen",
    entries: "Einträge",
  },
};

/** Translate a column, filter or title word; unknown words stay as they are. */
export function word(t: Labels, text: string): string {
  return t.words[text] ?? text;
}

export function labels(locale: string | undefined): Labels {
  return locale?.toLowerCase().startsWith("de") ? DE : EN;
}
