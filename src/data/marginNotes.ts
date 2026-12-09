export interface MarginNote {
  text: string;
  tag: 'tip' | 'sarcastic' | 'lore';
}

export const MARGIN_NOTES: MarginNote[] = [
  // Rules reminders with personality
  {
    tag: 'tip',
    text: 'Never let your Summoned Spirit outgrow your Ritual Level: the Abyss does not issue refunds.',
  },
  {
    tag: 'tip',
    text: 'If everyone hits 0 Fortitude at once, unanimously agree on a winner or you ALL lose. Yes, really.',
  },
  {
    tag: 'tip',
    text: 'Wood feeds Fire, Fire builds Earth, Earth forges Metal, Metal condenses Water, Water nourishes Wood. There will be a quiz.',
  },
  {
    tag: 'tip',
    text: 'Water extinguishes Fire, Fire melts Metal, Metal cuts Wood, Wood breaks Earth, Earth dams Water. Check your math before swinging.',
  },
  {
    tag: 'tip',
    text: "You can't attack an opponent's Fortitude directly if their Summon Zone is empty. Stop trying to punch the other wizard.",
  },
  {
    tag: 'tip',
    text: "Immortal keeps a spirit out of the Cemetery, but it does NOT stop overflow damage from hitting your face. Nice try.",
  },
  {
    tag: 'tip',
    text: "Attacking a face-down set card destroys it immediately. Unless it's a Trap, in which case congratulations, you played yourself.",
  },
  {
    tag: 'tip',
    text: "An opponent's Land affects your pentagram too unless you play your own Land. Free real estate, for better or worse.",
  },
  {
    tag: 'tip',
    text: 'Combat is locked until every duelist has had a Draw Phase. Put the crab down for thirty seconds.',
  },
  {
    tag: 'tip',
    text: 'Transforming a spirit does not cause Fatigue. Spirit bureaucracy considers it the exact same guy.',
  },
  {
    tag: 'tip',
    text: 'You can flip as many already-set Ritual cards per turn as you want, just never on the turn you set them.',
  },
  {
    tag: 'tip',
    text: 'In order to win, you must not lose. Please write that down.',
  },

  // Woods wizard & sarcastic quips
  {
    tag: 'sarcastic',
    text: "Sit down on that stump. We're playing before the moss eats the pentagram.",
  },
  {
    tag: 'sarcastic',
    text: "No, that stain in the corner is herbal tea. Probably. Don't lick the cardstock.",
  },
  {
    tag: 'sarcastic',
    text: 'Yes, the cards are nicer than the rest of the paper. I spent all the good ink on them.',
  },
  {
    tag: 'sarcastic',
    text: 'If you leave in the middle of a game, you lose. The forest remembers cowards.',
  },
  {
    tag: 'sarcastic',
    text: 'Rolling a 1 on the opening d6 is not bad luck, it is a character-building experience.',
  },
  {
    tag: 'sarcastic',
    text: 'Forgot to check your Ritual Level before End Phase? Classic. Wave goodbye to your Lv.5.',
  },

  // In-universe card lore jokes
  {
    tag: 'lore',
    text: "If Chainsaw Bird ate Berry's gun, imagine what it's going to do to your Ritual Zone.",
  },
  {
    tag: 'lore',
    text: 'Cetus refuses to enter the Abyss. Honestly, respect the boundary setting.',
  },
  {
    tag: 'lore',
    text: "Do not ask what 'D counters' stand for. Blackout gets very loud when you ask.",
  },
  {
    tag: 'lore',
    text: 'Bessel promises the knife is safely sharp. This statement is not legally binding.',
  },
  {
    tag: 'lore',
    text: "Please do not offer forest mushrooms to the Ex-Office Worker. He's already free from the shackles of guidance.",
  },
  {
    tag: 'lore',
    text: 'The sun is a deadly laser. Especially when Mature Shining Griffin has three Lychinus friends.',
  },
];
