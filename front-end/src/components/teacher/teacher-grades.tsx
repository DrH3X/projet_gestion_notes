"use client";

// Enseignant · « Saisie des notes » — saisie par classe et par matière.
//
// Flux : Section → Classe → Matière → tableau (une ligne par étudiant de la
// classe, colonnes DS / examen / TP pour la matière sélectionnée). Chaque
// cellule est éditable en ligne (création / modification / suppression).
//
// Les étudiants sont filtrés par classe (classeId) parmi les étudiants de
// l'enseignant ; les notes sont chargées pour la matière sélectionnée puis
// filtrées aux étudiants de la classe.

import { useMemo, useState } from "react";
import { ClipboardList, RefreshCw, Info, Users } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAsync } from "@/hooks/use-async";
import { useAuth } from "@/store/auth-store";
import { toast } from "sonner";
import { SectionHeader } from "@/components/shared/section-header";
import { StatCard } from "@/components/shared/stat-card";
import { ErrorState } from "@/components/shared/error-state";
import { EmptyState } from "@/components/shared/empty-state";
import { TableSkeleton } from "@/components/shared/loading";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  StudentGradeGrid,
  NOTE_TYPE_OPTIONS,
  noteColor,
} from "@/components/shared/student-grade-grid";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type {
  Affectations,
  Dossier,
  Matiere,
  Note,
  SoapFault,
} from "@/types";

/** Coerce a SOAP list-wrapper (single object or array) into a clean array. */
function toArray<T>(x: T | T[] | undefined | null): T[] {
  if (Array.isArray(x)) return x;
  if (x) return [x];
  return [];
}

export function TeacherGrades() {
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [selectedClasseId, setSelectedClasseId] = useState("");
  const [selectedMatiereId, setSelectedMatiereId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null);

  // Sections + classes affectées à l'enseignant (restreint à ses affectations).
  const user = useAuth((s) => s.user);
  const assignments = useAsync<Affectations>(
    () =>
      user?.id
        ? api.sections.teacherAssignments(user.id)
        : Promise.resolve({ sections: [], classes: [] } as Affectations),
    [user?.id],
  );
  const sections = toArray(assignments.data?.sections);
  const classes = toArray(assignments.data?.classes);
  const scLoading = assignments.loading;
  const scError = assignments.error;
  const refreshSC = () => void assignments.refetch();
  // Matières de l'enseignant.
  const subjects = useAsync<Matiere[]>(() => api.subjects.myList(), []);
  // Étudiants rattachés à l'enseignant (toutes classes confondues).
  const students = useAsync<Dossier[]>(() => api.students.teacherList(), []);
  // Notes de la matière sélectionnée (tous étudiants confondus).
  const notes = useAsync<Note[]>(
    () =>
      selectedMatiereId
        ? api.notes.teacherList(selectedMatiereId)
        : Promise.resolve([] as Note[]),
    [selectedMatiereId],
  );

  const filteredClasses = selectedSectionId
    ? classes.filter((c) => c.sectionId === selectedSectionId)
    : classes;
  const filteredStudents = useMemo(
    () =>
      (students.data ?? []).filter(
        (s) => !selectedClasseId || s.classeId === selectedClasseId,
      ),
    [students.data, selectedClasseId],
  );
  const filteredNotes = useMemo(
    () =>
      (notes.data ?? []).filter((n) =>
        filteredStudents.some((s) => s.id === n.etudiantId),
      ),
    [notes.data, filteredStudents],
  );
  const selectedMatiere = (subjects.data ?? []).find(
    (m) => m.id === selectedMatiereId,
  );
  const selectedClasse = classes.find((c) => c.id === selectedClasseId);
  const selectedSection = sections.find((s) => s.id === selectedSectionId);

  const loading = scLoading || subjects.loading || students.loading;
  const error = scError ?? subjects.error ?? students.error;

  const reload = () => {
    refreshSC();
    void subjects.refetch();
    void students.refetch();
    void notes.refetch();
  };
  const reloadNotes = () => void notes.refetch();

  const totalCells = filteredStudents.length * NOTE_TYPE_OPTIONS.length;
  const filledCells = filteredNotes.length;
  const summary = useMemo(() => {
    if (filteredNotes.length === 0)
      return { count: 0, moyenne: null as number | null };
    const sum = filteredNotes.reduce((s, n) => s + (n.valeur || 0), 0);
    return { count: filteredNotes.length, moyenne: sum / filteredNotes.length };
  }, [filteredNotes]);

  async function onDeleteConfirm() {
    if (!deleteTarget) return;
    try {
      await api.notes.remove(deleteTarget.id);
      toast.success("Note supprimée");
      setDeleteTarget(null);
      reloadNotes();
    } catch (err) {
      toast.error((err as SoapFault).message || "Échec de la suppression");
      setDeleteTarget(null);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Saisie des notes"
        description="Sélectionnez une section, une classe et une matière, puis saisissez les notes DS / examen / TP de chaque étudiant dans la grille."
        actions={
          <Button variant="outline" onClick={reload} disabled={loading}>
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            Actualiser
          </Button>
        }
      />

      {/* Filtres : Section → Classe → Matière */}
      <div className="grid gap-3 sm:grid-cols-3">
        <FilterField label="Section">
          <Select
            value={selectedSectionId || "all"}
            onValueChange={(v) => {
              setSelectedSectionId(v === "all" ? "" : v);
              setSelectedClasseId("");
            }}
          >
            <SelectTrigger className="h-9">
              <SelectValue placeholder="Toutes les sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toutes les sections</SelectItem>
              {sections.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.nom}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterField>

        <FilterField label="Classe">
          <Select
            value={selectedClasseId || "all"}
            onValueChange={(v) => setSelectedClasseId(v === "all" ? "" : v)}
            disabled={filteredClasses.length === 0}
          >
            <SelectTrigger className="h-9">
              <SelectValue
                placeholder={
                  filteredClasses.length === 0
                    ? "Aucune classe"
                    : "Toutes les classes"
                }
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toutes les classes</SelectItem>
              {filteredClasses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.nom}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterField>

        <FilterField label="Matière">
          <Select
            value={selectedMatiereId || "all"}
            onValueChange={(v) => setSelectedMatiereId(v === "all" ? "" : v)}
          >
            <SelectTrigger className="h-9">
              <SelectValue placeholder="Sélectionner une matière" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">— Choisir —</SelectItem>
              {(subjects.data ?? []).map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.intitule} (×{m.coefficient})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterField>
      </div>

      {/* États */}
      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !selectedMatiereId || !selectedMatiere ? (
        <EmptyState
          icon={ClipboardList}
          title="Sélectionnez une matière"
          description="Choisissez une section, une classe et une matière pour afficher la grille de saisie des notes de vos étudiants."
        />
      ) : filteredStudents.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Aucun étudiant"
          description={
            selectedClasse
              ? `Aucun étudiant ne vous est rattaché dans la classe ${selectedClasse.nom}.`
              : "Aucun étudiant ne vous est rattaché pour ce filtre."
          }
        />
      ) : notes.loading ? (
        <TableSkeleton rows={filteredStudents.length} cols={6} />
      ) : notes.error ? (
        <ErrorState error={notes.error} onRetry={reloadNotes} />
      ) : (
        <>
          {/* Bannière de contexte */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-2 text-sm">
            <Info className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{selectedMatiere.intitule}</span>
            <Badge variant="outline" className="ml-1">
              ×{selectedMatiere.coefficient}
            </Badge>
            {selectedSection ? (
              <Badge variant="outline">{selectedSection.nom}</Badge>
            ) : null}
            {selectedClasse ? (
              <Badge variant="outline">{selectedClasse.nom}</Badge>
            ) : null}
            <span className="text-muted-foreground">
              · {filteredStudents.length} étudiant(s) · {filledCells} /{" "}
              {totalCells} notes saisies · Saisissez une valeur puis appuyez sur{" "}
              <kbd className="rounded bg-background px-1 py-0.5 font-mono text-xs">
                Entrée
              </kbd>
              .
            </span>
          </div>

          {/* Cartes de synthèse */}
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Étudiants affichés"
              value={filteredStudents.length}
              hint="étudiant(s) dans la classe"
              icon={Users}
              accent="info"
            />
            <StatCard
              label="Notes saisies"
              value={summary.count}
              hint={`sur ${totalCells} cases`}
              icon={ClipboardList}
              accent="default"
            />
            <StatCard
              label="Moyenne des notes"
              value={
                summary.moyenne !== null ? summary.moyenne.toFixed(2) : "—"
              }
              hint={summary.moyenne !== null ? "/ 20" : "Aucune note"}
              icon={ClipboardList}
              accent={
                summary.moyenne === null
                  ? "default"
                  : summary.moyenne >= 10
                    ? "success"
                    : "danger"
              }
            />
          </div>

          {/* Grille de saisie (lignes = étudiants, colonnes DS/examen/TP) */}
          <StudentGradeGrid
            matiere={selectedMatiere}
            students={filteredStudents}
            notes={filteredNotes}
            onSaved={reloadNotes}
            onDelete={(n) => setDeleteTarget(n)}
          />
        </>
      )}

      {/* Confirmation de suppression (partagée) */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Supprimer la note ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement la note ${deleteTarget.type} (${Number(
                deleteTarget.valeur,
              ).toFixed(2)}/20) de ${deleteTarget.etudiantNom} ${deleteTarget.etudiantPrenom} en ${deleteTarget.matiereIntitule}. Cette opération est irréversible.`
            : ""
        }
        confirmLabel="Supprimer"
        destructive
        onConfirm={onDeleteConfirm}
      />
    </div>
  );
}

function FilterField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}
