"use client";

// StudentGradeGrid — tableau de saisie de notes par étudiant.
//
// Une ligne par étudiant, une colonne par type d'évaluation (DS / examen / TP),
// plus une colonne « Moy. » (moyenne simple des notes saisies pour l'étudiant
// sur la matière sélectionnée). Chaque cellule est éditable en ligne :
//   • case vide + valeur + Entrée      → POST saisirNote
//   • case remplie + valeur modifiée    → PUT modifierNote
//   • case remplie + valeur effacée     → ouverture confirmation suppression
//   • icône Corbeille                   → ouverture confirmation suppression
//   • Échap                             → annule la saisie en cours
//
// Toutes les notes concernent la même matière (passée en prop) ; le lookup
// des notes existantes se fait par `${etudiantId}:${type}`.

import {
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { RefreshCw, Trash2, Check } from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Dossier, Matiere, Note, SoapFault, TypeNote } from "@/types";

export const NOTE_TYPE_OPTIONS: TypeNote[] = ["DS", "examen", "TP"];

/** Couleur d'une note / moyenne : <10 rouge, [10,16[ normal, ≥16 vert. */
export function noteColor(v: number): string {
  if (v >= 16) return "text-emerald-600 dark:text-emerald-400";
  if (v >= 10) return "text-foreground";
  return "text-rose-600 dark:text-rose-400";
}

/** Mappe une SoapFault levée par saisirNote / modifierNote en toast lisible. */
export function handleNoteFault(err: SoapFault) {
  switch (err.code) {
    case "VALEUR_INVALIDE":
      toast.error(
        err.message || "Valeur invalide (note hors 0–20 ou type incorrect).",
      );
      break;
    case "DOUBLON":
      toast.error(
        "Une note de ce type existe déjà pour cet étudiant et cette matière.",
      );
      break;
    case "INTROUVABLE":
      toast.error(err.message || "Étudiant ou matière introuvable.");
      break;
    case "ACCES_REFUSE":
      toast.error(
        "Accès refusé : vous n'êtes pas responsable de cette matière.",
      );
      break;
    case "CHAMP_MANQUANT":
      toast.error("Champs manquants", { description: err.message });
      break;
    default:
      toast.error(err.message || "Erreur lors de l'enregistrement de la note.");
  }
}

export function StudentGradeGrid({
  matiere,
  students,
  notes,
  onSaved,
  onDelete,
}: {
  matiere: Matiere;
  students: Dossier[];
  notes: Note[];
  onSaved: () => void;
  onDelete: (n: Note) => void;
}) {
  // Lookup `${etudiantId}:${type}` → Note (toutes les notes sont pour `matiere`).
  const noteMap = useMemo(() => {
    const m = new Map<string, Note>();
    notes.forEach((n) => m.set(`${n.etudiantId}:${n.type}`, n));
    return m;
  }, [notes]);

  return (
    <Card>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[220px]">Étudiant</TableHead>
                <TableHead className="text-center">Matricule</TableHead>
                {NOTE_TYPE_OPTIONS.map((t) => (
                  <TableHead key={t} className="w-[150px] text-center">
                    {t}
                  </TableHead>
                ))}
                <TableHead className="text-right">Moy.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {students.map((s) => {
                const rowNotes = NOTE_TYPE_OPTIONS.map((t) =>
                  noteMap.get(`${s.id}:${t}`),
                ).filter((n): n is Note => Boolean(n));
                const rowAvg =
                  rowNotes.length > 0
                    ? rowNotes.reduce((a, n) => a + Number(n.valeur), 0) /
                      rowNotes.length
                    : null;
                return (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">
                      {s.nom} {s.prenom}
                    </TableCell>
                    <TableCell className="text-center font-mono text-xs text-muted-foreground">
                      {s.matricule || "—"}
                    </TableCell>
                    {NOTE_TYPE_OPTIONS.map((t) => (
                      <TableCell key={t} className="text-center">
                        <NoteCell
                          etudiantId={s.id}
                          matiereId={matiere.id}
                          type={t}
                          note={noteMap.get(`${s.id}:${t}`)}
                          onSaved={onSaved}
                          onDelete={onDelete}
                        />
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      {rowAvg != null ? (
                        <span
                          className={cn(
                            "font-mono font-semibold tabular-nums",
                            noteColor(rowAvg),
                          )}
                        >
                          {rowAvg.toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

// ===========================================================================
// NoteCell — cellule éditable en ligne (création / modification / suppression)
// ===========================================================================

function NoteCell({
  etudiantId,
  matiereId,
  type,
  note,
  onSaved,
  onDelete,
}: {
  etudiantId: string;
  matiereId: string;
  type: TypeNote;
  note?: Note;
  onSaved: () => void;
  onDelete: (n: Note) => void;
}) {
  const [value, setValue] = useState(note ? String(note.valeur) : "");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Resynchronise la valeur locale quand la note sous-jacente change (après un reload).
  useEffect(() => {
    setValue(note ? String(note.valeur) : "");
    setDirty(false);
    setErr(null);
  }, [note?.id, note?.valeur]);

  const original = note ? String(note.valeur) : "";

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setValue(v);
    setDirty(v !== original);
    setErr(null);
  };

  const validate = (
    v: string,
  ): { ok: boolean; n: number | null; msg?: string } => {
    if (v === "") return { ok: true, n: null };
    const n = Number(v);
    if (Number.isNaN(n)) return { ok: false, n: null, msg: "Nombre requis" };
    if (n < 0 || n > 20) return { ok: false, n: null, msg: "0 – 20" };
    return { ok: true, n };
  };

  const save = async () => {
    const v = value.trim();
    const check = validate(v);
    if (!check.ok) {
      setErr(check.msg ?? "Invalide");
      return;
    }
    if (!dirty) return;

    // Effacer une note existante → suppression.
    if (check.n === null && note) {
      onDelete(note);
      return;
    }
    // Vide sans note existante → rien à enregistrer.
    if (check.n === null && !note) {
      setDirty(false);
      return;
    }

    setSaving(true);
    setErr(null);
    try {
      if (note) {
        await api.notes.update({
          id: note.id,
          valeur: check.n as number,
          type,
        });
        toast.success(`${type} mis à jour (${(check.n as number).toFixed(2)}).`);
      } else {
        await api.notes.create({
          etudiantId,
          matiereId,
          valeur: check.n as number,
          type,
        });
        toast.success(`${type} saisi (${(check.n as number).toFixed(2)}).`);
      }
      onSaved();
    } catch (e) {
      handleNoteFault(e as SoapFault);
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      setValue(original);
      setDirty(false);
      setErr(null);
    }
  };

  return (
    <div className="flex items-center justify-center gap-1">
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        max={20}
        step={0.25}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        disabled={saving}
        placeholder="–"
        aria-label={`Note ${type}`}
        className={cn(
          "h-8 w-16 text-center font-mono tabular-nums",
          note && noteColor(Number(note.valeur)),
          err && "border-rose-500 focus-visible:ring-rose-500",
          dirty && !err && "border-amber-400 ring-2 ring-amber-400/60",
        )}
      />
      {dirty && !err && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-emerald-600 hover:text-emerald-700"
          onClick={() => void save()}
          disabled={saving}
          aria-label="Enregistrer"
          title="Enregistrer (Entrée)"
        >
          {saving ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
        </Button>
      )}
      {note && !dirty && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          onClick={() => onDelete(note)}
          disabled={saving}
          aria-label="Supprimer la note"
          title="Supprimer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
      {err && (
        <span className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
          {err}
        </span>
      )}
    </div>
  );
}
