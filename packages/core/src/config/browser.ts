// Was die Verwaltung der Konfiguration im Browser braucht, ohne Server und ohne Datenbank: Prüfen beim Tippen, Vergleichen, Ausgeben und Einlesen.
export { compareSnapshots, completeSnapshot, type ConfigChange } from './compare.ts';
export { exportConfig, importConfig, mergeConfig, type ConfigFile } from './file.ts';
export { lintSnapshot, type Finding } from './lint.ts';
export { resolveClasses, type Snapshot } from './snapshot.ts';
export { mergeSnapshots } from './merge.ts';
export { compile, ExpressionError, references, type Expr } from './expression.ts';
export { checkPattern, formatNumber, revisionCode } from '../numbers.ts';
