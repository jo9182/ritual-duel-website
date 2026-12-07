import { KeywordId } from '../types/card';

export interface KeywordDefinition {
  id: KeywordId;
  label: string;
  summary: string;
  category: 'zone' | 'combat' | 'resource' | 'status';
}

export const KEYWORD_GLOSSARY: Record<KeywordId, KeywordDefinition> = {
  Land: {
    id: 'Land',
    label: 'Land',
    summary:
      'Listed in the lore section. When activated, moves to your Land Zone (cannot be attacked without Landbreaker). Contributes elemental regeneration/degeneration to adjacent fields unless that player has a Land of their own.',
    category: 'zone',
  },
  Action: {
    id: 'Action',
    label: 'Action',
    summary:
      'Listed in the lore section. To activate, you must have a card in your Ritual or Summon Zone whose element matches this Action card or regenerates your Summoned Spirit. Destroyed after resolving.',
    category: 'zone',
  },
  Landbreaker: {
    id: 'Landbreaker',
    label: 'Landbreaker',
    summary: 'This card may target Land cards for attacks.',
    category: 'combat',
  },
  Recall: {
    id: 'Recall',
    label: 'Recall',
    summary: 'Add a card from your Cemetery to your hand.',
    category: 'resource',
  },
  Dredge: {
    id: 'Dredge',
    label: 'Dredge',
    summary: 'Add a card from your Abyss to your hand.',
    category: 'resource',
  },
  Call: {
    id: 'Call',
    label: 'Call',
    summary: 'Search your Deck and add a matching card to your hand, then shuffle.',
    category: 'resource',
  },
  Gear: {
    id: 'Gear',
    label: 'Gear[X]',
    summary:
      'If your Summoned Spirit matches X, you may use this card’s effect and change your Summoned Spirit’s attack element to match this card.',
    category: 'status',
  },
  Healing: {
    id: 'Healing',
    label: 'Healing',
    summary: 'Fortitude is restored at every player’s Restoration phase, not just your own.',
    category: 'status',
  },
  Scry: {
    id: 'Scry',
    label: 'Scry X',
    summary: 'Look at X face-down set cards on the field.',
    category: 'resource',
  },
  Dissipation: {
    id: 'Dissipation',
    label: 'Dissipation X',
    summary:
      'When attacking the Ritual Zone, may attack X targets simultaneously using pre-combat stats for combat and overflow calculations.',
    category: 'combat',
  },
  Blocker: {
    id: 'Blocker',
    label: 'Blocker',
    summary:
      'While in your Summon Zone, when an opponent attacks a card in your Ritual Zone you may redirect the attack to this spirit.',
    category: 'combat',
  },
  Swarming: {
    id: 'Swarming',
    label: 'Swarming X',
    summary:
      'While in the Summon Zone, add the base attack of all your other spirits with X lore onto this card’s base attack.',
    category: 'combat',
  },
  Slowstrike: {
    id: 'Slowstrike',
    label: 'Slowstrike',
    summary: 'Deals combat damage after a spirit without Slowstrike.',
    category: 'combat',
  },
  Swiftstrike: {
    id: 'Swiftstrike',
    label: 'Swiftstrike',
    summary: 'Deals combat damage before a spirit without Swiftstrike.',
    category: 'combat',
  },
  Vendetta: {
    id: 'Vendetta',
    label: 'Vendetta',
    summary: 'Must attack a card with Revenge counters whenever one is available.',
    category: 'combat',
  },
  Unblockable: {
    id: 'Unblockable',
    label: 'Unblockable',
    summary: 'This spirit’s attacks cannot be blocked.',
    category: 'combat',
  },
  Tribute: {
    id: 'Tribute',
    label: 'Tribute',
    summary: 'Send the card to the Cemetery (or Abyss if specified). Does not count as Destruction.',
    category: 'zone',
  },
  Lifelink: {
    id: 'Lifelink',
    label: 'Lifelink',
    summary: 'Gain Fortitude equal to the overflow damage dealt to your opponent’s Fortitude by this spirit.',
    category: 'combat',
  },
  Soullink: {
    id: 'Soullink',
    label: 'Soullink',
    summary: 'Overflow damage still applies even when this card is in the Ritual Zone.',
    category: 'combat',
  },
  Unhealable: {
    id: 'Unhealable',
    label: 'Unhealable',
    summary: 'Does not restore Fortitude during the Restoration phase.',
    category: 'status',
  },
  Mill: {
    id: 'Mill',
    label: 'Mill X',
    summary: 'Send X cards from the top of your deck to the Cemetery.',
    category: 'resource',
  },
  Destruction: {
    id: 'Destruction',
    label: 'Destruction',
    summary: 'Triggers when a card is destroyed and sent from the field to the Cemetery or Abyss.',
    category: 'zone',
  },
  Transform: {
    id: 'Transform',
    label: 'Transform',
    summary:
      'Search deck or hand for the Transformation target, Tribute this card, transfer all counters, and lay the transformation in the same zone. Does not count as a summon and does not cause Fatigue.',
    category: 'zone',
  },
  Transformation: {
    id: 'Transformation',
    label: 'Transformation(X)',
    summary: 'This card is the transformation target for X.',
    category: 'zone',
  },
  Immortal: {
    id: 'Immortal',
    label: 'Immortal',
    summary:
      'Cannot be destroyed or sent to the Cemetery by damage; however, overflow damage is still dealt to its controller when attacked. (Can still be sent to the Abyss.)',
    category: 'status',
  },
};

export const KEYWORD_LIST = Object.values(KEYWORD_GLOSSARY);
