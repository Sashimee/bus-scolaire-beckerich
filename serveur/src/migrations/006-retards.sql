-- Retards signalés par les parents. Voir docs/plan.md, « Retards signalés — décisions ».
--
-- Additive seulement : l'image précédente nomme ses colonnes à l'insertion, les défauts
-- s'appliquent, et elle ignore la table.

-- La liste des bus est le seul indice sur le foyer que la base porte : une date et non un
-- instant, et l'invariant garantit qu'aucune liste n'échappe à la péremption faute de date.
alter table abonnement
  add column if not exists bus jsonb not null default '[]'
    check (jsonb_typeof(bus) = 'array');
alter table abonnement
  add column if not exists bus_vus_le date;
alter table abonnement
  add constraint abonnement_bus_vus_le
    check ((bus = '[]') = (bus_vus_le is null));
create index if not exists abonnement_bus on abonnement using gin (bus);

-- Aucun endpoint ni empreinte ici : les voix vivent dans `ephemere` le temps de la fenêtre.
create table if not exists signalement_retard (
  id             bigserial   primary key,
  service        text        not null,
  jour           date        not null,
  minutes        integer     not null check (minutes in (5, 10, 15, 20, 30)),
  voix           integer     not null default 1,
  signale_le     timestamptz not null default now(),
  mis_a_jour_le  timestamptz not null default now(),
  expire_le      timestamptz not null,
  minutes_notifiees integer,
  notifications  integer     not null default 0,
  annule_le      timestamptz,
  annule_par     text,
  unique (service, jour)
);
create index if not exists signalement_retard_expire on signalement_retard (expire_le);
