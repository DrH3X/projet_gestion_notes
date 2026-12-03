// src/controllers/accountsController.js
// Sprint 2 — Gestion des comptes (students + teachers)
// CRUD operations: creerCompte, listerComptes, modifierCompte, supprimerCompte
// All operations are restricted to role "administrateur" (enforced in the service).

const {
  sequelize,
  User,
  Etudiant,
  Section,
  Classe,
  EnseignantSection,
  EnseignantClasse,
} = require('../models');
const { hashPassword } = require('../utils/hachage');
const { buildFault, FaultCodes } = require('../utils/erreurs');

// Allowed roles for an account
const VALID_ROLES = ['administrateur', 'enseignant', 'etudiant'];

/**
 * Internal helper: shape a User row for the SOAP response.
 */
function toCompte(user) {
  return {
    id: user.id,
    nom: user.nom,
    prenom: user.prenom,
    email: user.email,
    role: user.role,
    classe: user.classe || '',
  };
}

/**
 * creerCompte — BF1 (Créer les comptes des étudiants et des enseignants)
 * Input: { nom, prenom, email, motDePasse, role, classe?, sectionId?, classeId?, dateNaissance?, adresse? }
 *
 * For role=etudiant: creates the Etudiant dossier with sectionId/classeId.
 * For role=enseignant: assigns the teacher to the provided sectionId/classeId
 *   (via EnseignantSection/EnseignantClasse junction tables).
 * Output: { compte }
 */
async function creerCompte(args) {
  const {
    nom,
    prenom,
    email,
    motDePasse,
    role,
    classe,
    sectionId,
    classeId,
    dateNaissance,
    adresse,
  } = args || {};

  // 1. Vérifier les champs obligatoires
  const missing = [];

  if (!nom) missing.push('nom');
  if (!prenom) missing.push('prenom');
  if (!email) missing.push('email');
  if (!motDePasse) missing.push('motDePasse');
  if (!role) missing.push('role');

  if (missing.length) {
    throw buildFault(
      FaultCodes.CHAMP_MANQUANT,
      'Champs obligatoires manquants',
      missing
    );
  }

  // 2. Vérifier le rôle
  if (!VALID_ROLES.includes(role)) {
    throw buildFault(
      FaultCodes.VALEUR_INVALIDE,
      `Rôle invalide : ${role}`
    );
  }

  // 3. Vérifier l'unicité de l'email
  const existingUser = await User.findOne({ where: { email } });

  if (existingUser) {
    throw buildFault(
      FaultCodes.DOUBLON,
      `Un compte existe déjà avec l'email ${email}`
    );
  }

  // 4. Normaliser les identifiants
  const finalSectionId = sectionId || null;
  const finalClasseId = classeId || null;

  let selectedSection = null;
  let selectedClasse = null;

  // 5. Vérifier les affectations d'un étudiant
  if (role === 'etudiant') {
    if (!finalSectionId || !finalClasseId) {
      throw buildFault(
        FaultCodes.CHAMP_MANQUANT,
        'La section et la classe sont obligatoires pour un étudiant',
        [
          ...(!finalSectionId ? ['sectionId'] : []),
          ...(!finalClasseId ? ['classeId'] : []),
        ]
      );
    }

    selectedSection = await Section.findByPk(finalSectionId);
    if (!selectedSection) {
      throw buildFault(FaultCodes.INTROUVABLE, 'Section introuvable');
    }

    selectedClasse = await Classe.findByPk(finalClasseId);
    if (!selectedClasse) {
      throw buildFault(FaultCodes.INTROUVABLE, 'Classe introuvable');
    }

    if (String(selectedClasse.sectionId) !== String(selectedSection.id)) {
      throw buildFault(
        FaultCodes.VALEUR_INVALIDE,
        'La classe sélectionnée ne correspond pas à la section choisie'
      );
    }
  }

  // 5b. Vérifier les affectations d'un enseignant (section/classe optionnelles
  //     mais si fournies doivent exister et être cohérentes)
  if (role === 'enseignant' && (finalSectionId || finalClasseId)) {
    if (finalSectionId) {
      selectedSection = await Section.findByPk(finalSectionId);
      if (!selectedSection) {
        throw buildFault(FaultCodes.INTROUVABLE, 'Section introuvable');
      }
    }
    if (finalClasseId) {
      selectedClasse = await Classe.findByPk(finalClasseId);
      if (!selectedClasse) {
        throw buildFault(FaultCodes.INTROUVABLE, 'Classe introuvable');
      }
      if (selectedSection && String(selectedClasse.sectionId) !== String(selectedSection.id)) {
        throw buildFault(
          FaultCodes.VALEUR_INVALIDE,
          'La classe sélectionnée ne correspond pas à la section choisie'
        );
      }
    }
  }

  // 6. Générer le matricule de l'étudiant
  const matricule = role === 'etudiant' ? await generateUniqueMatricule() : null;

  // 7. Créer le compte et son dossier dans une transaction
  return sequelize.transaction(async (transaction) => {
    const user = await User.create(
      {
        nom,
        prenom,
        email,
        motDePasse: await hashPassword(motDePasse),
        role,
        classe:
          role === 'etudiant'
            ? selectedClasse.nom
            : classe || null,
      },
      { transaction }
    );

    // 8. Enregistrer les identifiants académiques pour un étudiant
    if (role === 'etudiant') {
      await Etudiant.create(
        {
          userId: user.id,
          matricule,
          dateNaissance: dateNaissance || null,
          adresse: adresse || null,
          sectionId: selectedSection.id,
          classeId: selectedClasse.id,
        },
        { transaction }
      );
    }

    // 9. Assigner l'enseignant à la section/classe fournie
    if (role === 'enseignant') {
      if (selectedSection) {
        await EnseignantSection.create(
          { userId: user.id, sectionId: selectedSection.id },
          { transaction }
        );
      }
      if (selectedClasse) {
        await EnseignantClasse.create(
          { userId: user.id, classeId: selectedClasse.id },
          { transaction }
        );
      }
    }

    return { compte: toCompte(user) };
  });
}

/**
 * Generate a unique matricule of the form "ETU-<8 hex chars>".
 */
async function generateUniqueMatricule() {
  const { randomUUID } = require('crypto');
  for (let i = 0; i < 5; i++) {
    const candidate =
      'ETU-' + randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
    const conflict = await Etudiant.findOne({ where: { matricule: candidate } });
    if (!conflict) return candidate;
  }
  return 'ETU-' + Date.now().toString(36).toUpperCase();
}

/**
 * listerComptes — BF2 (Consulter la liste des étudiants et des enseignants)
 */
async function listerComptes(args = {}) {
  const { role } = args || {};
  const where = {};
  if (role) {
    if (!VALID_ROLES.includes(role)) {
      throw buildFault(FaultCodes.VALEUR_INVALIDE, `Rôle invalide: ${role}`);
    }
    where.role = role;
  }

  const users = await User.findAll({
    where,
    order: [['id', 'ASC']],
    attributes: ['id', 'nom', 'prenom', 'email', 'role', 'classe'],
  });

  return { comptes: { compte: users.map(toCompte) } };
}

/**
 * modifierCompte — BF3 (Modifier les informations des comptes)
 * Input: { id, nom?, prenom?, email?, classe?, motDePasse?, sectionId?, classeId? }
 *
 * For role=etudiant: also updates Etudiant.sectionId and Etudiant.classeId.
 * For role=enseignant: also updates EnseignantSection/EnseignantClasse assignments.
 * Output: { compte }
 */
async function modifierCompte(args) {
  const {
    id,
    nom,
    prenom,
    email,
    classe,
    motDePasse,
    sectionId,
    classeId,
  } = args || {};

  if (!id) {
    throw buildFault(FaultCodes.CHAMP_MANQUANT, 'Champs obligatoires manquants', ['id']);
  }

  const user = await User.findByPk(id);
  if (!user) {
    throw buildFault(FaultCodes.INTROUVABLE, `Aucun compte avec l'id ${id}`);
  }

  // Validate new email uniqueness (if changing)
  if (email && email !== user.email) {
    const conflict = await User.findOne({ where: { email } });
    if (conflict) {
      throw buildFault(FaultCodes.DOUBLON, `Un compte existe déjà avec l'email ${email}`);
    }
    user.email = email;
  }

  if (nom) user.nom = nom;
  if (prenom) user.prenom = prenom;

  // Optional password reset
  if (motDePasse) {
    user.motDePasse = await hashPassword(motDePasse);
  }

  // --- Mise à jour de la section/classe d'un étudiant ---
  if (user.role === 'etudiant' && (sectionId || classeId)) {
    const etudiant = await Etudiant.findOne({ where: { userId: user.id } });
    if (etudiant) {
      let newSectionId = sectionId || etudiant.sectionId;
      let newClasseId = classeId || etudiant.classeId;

      // Valider la cohérence section/classe
      if (newSectionId && newClasseId) {
        const section = await Section.findByPk(newSectionId);
        if (!section) throw buildFault(FaultCodes.INTROUVABLE, 'Section introuvable');

        const classe = await Classe.findByPk(newClasseId);
        if (!classe) throw buildFault(FaultCodes.INTROUVABLE, 'Classe introuvable');

        if (String(classe.sectionId) !== String(newSectionId)) {
          throw buildFault(
            FaultCodes.VALEUR_INVALIDE,
            'La classe ne correspond pas à la section'
          );
        }
      }

      if (sectionId !== undefined) etudiant.sectionId = newSectionId;
      if (classeId !== undefined) etudiant.classeId = newClasseId;
      await etudiant.save();

      // Mettre à jour le champ dénormalisé User.classe
      if (newClasseId) {
        const classe = await Classe.findByPk(newClasseId);
        if (classe) user.classe = classe.nom;
      }
    }
  }

  // --- Mise à jour des affectations d'un enseignant ---
  if (user.role === 'enseignant' && (sectionId || classeId)) {
    // Remplacer l'affectation de section
    if (sectionId) {
      const section = await Section.findByPk(sectionId);
      if (!section) throw buildFault(FaultCodes.INTROUVABLE, 'Section introuvable');

      await EnseignantSection.destroy({ where: { userId: user.id } });
      await EnseignantSection.create({ userId: user.id, sectionId });
    }

    // Remplacer l'affectation de classe
    if (classeId) {
      const classe = await Classe.findByPk(classeId);
      if (!classe) throw buildFault(FaultCodes.INTROUVABLE, 'Classe introuvable');

      await EnseignantClasse.destroy({ where: { userId: user.id } });
      await EnseignantClasse.create({ userId: user.id, classeId });

      user.classe = classe.nom;
    }
  }

  // Mettre à jour le champ classe si fourni directement
  if (classe !== undefined && !sectionId && !classeId) {
    user.classe = classe || null;
  }

  await user.save();
  return { compte: toCompte(user) };
}

/**
 * supprimerCompte — BF4 (Supprimer les comptes)
 */
async function supprimerCompte({ id }) {
  if (!id) {
    throw buildFault(FaultCodes.CHAMP_MANQUANT, 'Champs obligatoires manquants', ['id']);
  }

  const user = await User.findByPk(id);
  if (!user) {
    throw buildFault(FaultCodes.INTROUVABLE, `Aucun compte avec l'id ${id}`);
  }

  // Supprimer aussi les affectations enseignant si c'est un enseignant
  if (user.role === 'enseignant') {
    await EnseignantSection.destroy({ where: { userId: user.id } });
    await EnseignantClasse.destroy({ where: { userId: user.id } });
  }

  await user.destroy();
  return { succes: true, message: `Compte #${id} supprimé` };
}

module.exports = {
  creerCompte,
  listerComptes,
  modifierCompte,
  supprimerCompte,
  toCompte,
};
