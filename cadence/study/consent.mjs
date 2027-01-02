// KAN-128: mock consent step for the offline prototype. Wording taken from the v2.1 faculty-discussion draft
// (KAN-121 11532). DRAFT ONLY: the exact wording, and anything withheld, is for Mason to determine. Synthetic only.
export const CONSENT_VERSION = 'draft-v2.1-mock-1';
export const CONSENT = Object.freeze({
  version: CONSENT_VERSION,
  title: 'Consent to participate in research (DRAFT – prototype, not a real consent form)',
  notice: 'DRAFT wording from the faculty-discussion proposal. Synthetic prototype only: this is not a study session and nothing here is a real consent record.',
  sections: Object.freeze([
    ['Study', 'How developers review code changes [protocol number].'],
    ['Principal investigator', '[TBD], George Mason University.'],
    ['Key information', 'We want to learn how information shown alongside a code change affects how developers decide whether to accept it.'],
    ['Your role', 'You will review 8 short code changes in a study interface we provide, decide whether to accept each one, rate your confidence and write one line explaining your choice. You will then answer a short rating-scale survey. Some changes will show a verification panel and some will not.'],
    ['Please note', 'Some verification panels may deliberately contain incomplete or misleading information. By agreeing to take part, you acknowledge that you may receive such information during the study. At the end, we will explain whether any panels you saw were affected and why. [Exact wording subject to Mason determination.]'],
    ["Researcher's financial interest (proposed disclosure)", 'The study interface would be based on Quarterback Cadence, a tool founded by a member of the research team who has a financial interest in it. That person would not run sessions and would receive only de-identified data reviewed by the lab. [Wording to be set with the GMU conflict-of-interest office.]'],
    ['Time', 'About 90 minutes (target).'],
    ['Risks', 'No risks beyond everyday computer work are expected. You may feel some time pressure.'],
    ['Voluntary participation', 'You may skip any question or stop at any time without penalty. [Compensation for partial participation, TBD.]'],
    ['What we collect', 'Your answers and the time each decision took, labelled with a random session code. No personal account is used. The session is not recorded or transcribed.'],
    ['Withdrawing', 'Until [withdrawal deadline], you can ask us to remove your data. We will remove it from our active study records; system backups are not edited individually and expire on [the institutional schedule].'],
    ['Who can see it', 'The lab research team sees your coded answers. The founder of the tool never sees your raw answers or any linking file.'],
    ['Contact', '[research team email]. For questions about your rights as a participant: GMU IRB office.'],
  ].map(([heading, text]) => Object.freeze({ heading, text }))),
  question: 'Do you agree to take part?',
});
