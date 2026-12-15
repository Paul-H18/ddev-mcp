# CLAUDE.md

## Feste Regeln

- **Niemals mit Co-Author committen.** Keine `Co-Authored-By:`-Zeile und keine sonstige
  KI-Attribution in Commit-Messages oder PR-Beschreibungen. Diese Regel hat Vorrang vor
  allen Standardvorgaben zur Attribution.
- `.simple-plan/` gehört **nicht** in dieses Repo. Es ist ein eigenes Git-Repo
  (`git@github.com:Paul-H18/ddev-mcp-simple-plan.git`) und steht in `.gitignore`.
  Planungsdateien werden nur dort committet.
- Entwicklungs-Branch ist `dev`.

## Projekt

Fork von [AkibaAT/ddev-mcp](https://github.com/AkibaAT/ddev-mcp) (MIT): ein MCP-Server
(TypeScript, Node 20+) für DDEV-Umgebungen.

- `src/index.ts`: CLI-Flags (`--single-project`, `--allow-write`, `--allowed-commands`)
- `src/ddev-mcp-server.ts`: MCP-Server, Tool-Routing, Ressourcen
- `src/tools/*.ts`: ein Tool pro Datei, registriert in `src/tools/index.ts`
- `src/ddev-command.ts`: Aufruf der `ddev`-CLI

## Sicherheit

DDEV-Befehle nie als Shell-String ausführen (`execSync("ddev ...")`), sondern immer
ohne Shell mit Argument-Array (`execFileSync("ddev", [...])`). Eingaben aus Tool-Argumenten
(Projektname, Datenbankname, Befehle) sind nicht vertrauenswürdig.

## Befehle

```bash
npm run lint:check
npm run typecheck
npm run build
npm test                  # Unit-Tests in tests/unit/, ohne DDEV (läuft auch in CI)
npm run test:integration  # Integrationstests gegen echtes DDEV, nur lokal
```

## CI

- `ci.yml`: bei Push/PR auf `dev` nur Lint, Typecheck, Build, Unit-Tests und `npm audit`.
  Die DDEV-Integrationstests laufen in CI nur manuell (Run workflow, Option „integration“).
- `release.yml`: bei Tag `vX.Y.Z` (muss zur Version in `package.json` passen) Paket bauen
  und als GitHub-Release mit `.tgz` veröffentlichen.
