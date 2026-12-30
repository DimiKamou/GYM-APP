/**
 * Greek — the DEFAULT locale, and the file that DEFINES the resource shape.
 *
 * `Translation` is `typeof el`, so `en.ts` is checked against this object: a key added here
 * and forgotten there is a compile error, not a screen that silently renders `settings.theme`
 * to an English-speaking trainer. Greek is the source rather than English because Greek is
 * what ships — the fallback is allowed to lag, the default is not.
 *
 * Ported from `L` in the design prototype's `trainhub-data.js`, with these deliberate changes:
 *
 *  - **Counted nouns are real plural keys** (`_one` / `_other`), not a base string with an "s"
 *    glued on. The prototype rendered `t.exercise + "s"`, which is "Άσκησηs" in Greek, and used
 *    the bare plural `t.sessions` after a number, which is "1 προπονήσεις". i18next picks the
 *    form from `Intl.PluralRules`, so Greek gets `προπόνηση` at 1 and English gets `session`.
 *    See the `counts` group.
 *  - **Roles are `owner` and `trainer` only.** The prototype had four; the schema has two
 *    (`MemberRole`). Shipping labels for roles the database cannot store invites a screen to
 *    render a role nobody can ever hold.
 *  - **`csv` is an object, not a positional array.** As an array, inserting a column meant
 *    renumbering eleven strings in two languages and the mistake was invisible until export.
 *  - **Dropped:** `local`, `warning`, `demoLogin`, `continueWithGoogle`, `googleDemoNote`,
 *    `resetDemo`, `resetConfirm`. Those describe a localStorage prototype with Google sign-in
 *    and a demo-reset button. This app is Supabase-backed with email OTP and has none of them;
 *    `auth.notConfigured*` replaces `warning` with the state that can actually occur.
 *
 * Keys under `categories`, `equipmentTypes`, `apptTypes`, `roles`, `statuses` and `setKinds`
 * are exactly the domain unions in `@/domain/types`, so `t(\`categories.${category}\`)` is
 * total for every value the database can hold.
 */
export const el = {
  brand: {
    name: 'PowerHouse',
    tagline: 'Κάθε προπόνηση, με το όνομα του προπονητή της.',
  },

  common: {
    more: 'Περισσότερα',
    add: 'Προσθήκη',
    back: 'Πίσω',
    cancel: 'Άκυρο',
    close: 'Κλείσιμο',
    date: 'Ημερομηνία',
    delete: 'Διαγραφή',
    done: 'Έτοιμο',
    edit: 'Επεξεργασία',
    email: 'Email',
    filterAll: 'Όλα',
    loading: 'Φόρτωση…',
    name: 'Όνομα',
    none: 'Κανένα',
    notes: 'Σημειώσεις',
    or: 'ή',
    retry: 'Δοκίμασε ξανά',
    role: 'Ρόλος',
    save: 'Αποθήκευση',
    saved: 'Αυτόματη αποθήκευση',
    search: 'Αναζήτηση',
    showPassword: 'Εμφάνιση κωδικού',
    hidePassword: 'Απόκρυψη κωδικού',
    time: 'Ώρα',
    unassigned: 'Χωρίς ανάθεση',
    undo: 'Αναίρεση',
    archive: 'Αρχειοθέτηση',
    confirm: 'Επιβεβαίωση',
    copy: 'Αντιγραφή',
    copied: 'Αντιγράφηκε',
    optional: 'Προαιρετικό',
    /** A write that left the device but has not reached a server. Not an error, and never
        rendered as one — the coach's set is safe, it is just not shared yet. */
    queued: 'Στην ουρά — θα σταλεί μόλις υπάρξει σύνδεση.',
    remove: 'Αφαίρεση',
    you: 'Εσύ',
  },

  nav: {
    dashboard: 'Πίνακας',
    athletes: 'Αθλητές',
    calendar: 'Ημερολόγιο',
    library: 'Ασκήσεις',
    team: 'Ομάδα',
    settings: 'Ρυθμίσεις',
    /** aria-label on the tab bar itself — a screen reader needs the landmark named. */
    primary: 'Κύρια πλοήγηση',
  },

  /**
   * Counted nouns. Every one of these takes `{{count}}` and exists in both plural categories
   * Greek and English use (`one` and `other`). `σετ` and `ραντεβού` are genuinely invariant in
   * Greek — the two identical strings are the correct answer, not a copy-paste slip.
   */
  counts: {
    athlete_one: '{{count}} αθλητής',
    athlete_other: '{{count}} αθλητές',
    session_one: '{{count}} προπόνηση',
    session_other: '{{count}} προπονήσεις',
    exercise_one: '{{count}} άσκηση',
    exercise_other: '{{count}} ασκήσεις',
    set_one: '{{count}} σετ',
    set_other: '{{count}} σετ',
    rep_one: '{{count}} επανάληψη',
    rep_other: '{{count}} επαναλήψεις',
    member_one: '{{count}} μέλος',
    member_other: '{{count}} μέλη',
    coach_one: '{{count}} προπονητής',
    coach_other: '{{count}} προπονητές',
    appointment_one: '{{count}} ραντεβού',
    appointment_other: '{{count}} ραντεβού',
    minute_one: '{{count}} λεπτό',
    minute_other: '{{count}} λεπτά',
  },

  auth: {
    title: 'Καλώς ήρθες',
    subtitle: 'Το πρόγραμμα και η πρόοδός σου, πάντα μαζί σου.',
    signIn: 'Σύνδεση',
    createAccount: 'Νέος λογαριασμός',
    emailLabel: 'Email',
    emailPlaceholder: 'onoma@parádeigma.gr',
    yourName: 'Όνομα',
    sendCode: 'Στείλε μου κωδικό',
    codeLabel: 'Κωδικός μιας χρήσης',
    codeSent: 'Στείλαμε 6ψήφιο κωδικό στο {{email}}.',
    verify: 'Επιβεβαίωση',
    resendCode: 'Νέα αποστολή κωδικού',
    changeEmail: 'Αλλαγή email',
    signOut: 'Αποσύνδεση',
    signedInAs: 'Σύνδεση ως',
    account: 'Λογαριασμός',
    checkingSession: 'Έλεγχος σύνδεσης…',
    haveInvite: 'Έχεις σύνδεσμο πρόσκλησης;',
    notConfiguredTitle: 'Ο διακομιστής δεν έχει ρυθμιστεί',
    notConfiguredBody: 'Λείπουν οι μεταβλητές περιβάλλοντος: {{vars}}.',
    otpHint: 'Χωρίς κωδικό πρόσβασης: σου στέλνουμε 6ψήφιο κωδικό στο email. Είναι και ο τρόπος να μπεις αν ξέχασες τον κωδικό σου.',
    continueWithGoogle: 'Συνέχεια με Google',
    continueWithMicrosoft: 'Συνέχεια με Microsoft',
    continueWithApple: 'Συνέχεια με Apple',
    providerFailed: 'Η σύνδεση με {{provider}} δεν ξεκίνησε.',
    modeLabel: 'Σύνδεση ή εγγραφή',
    modeSignIn: 'Σύνδεση',
    modeSignUp: 'Εγγραφή',
    identifierLabel: 'Όνομα χρήστη ή email',
    /** The trainers' accounts come from the Streamlit pilot: a username, never an address. */
    identifierHint: 'Οι προπονητές γράφουν το όνομα χρήστη τους, π.χ. dimitris.',
    identifierRequired: 'Γράψε όνομα χρήστη ή email.',
    usernameInvalid: 'Το όνομα χρήστη δέχεται μόνο λατινικά γράμματα, αριθμούς, τελεία, παύλα και κάτω παύλα.',
    passwordLabel: 'Κωδικός πρόσβασης',
    passwordRequired: 'Γράψε τον κωδικό σου.',
    passwordHint: 'Τουλάχιστον {{min}} χαρακτήρες.',
    passwordTooShort: 'Ο κωδικός θέλει τουλάχιστον {{min}} χαρακτήρες.',
    wrongPassword: 'Λάθος όνομα χρήστη ή κωδικός. Αν τον ξέχασες, ζήτα νέο από τον ιδιοκτήτη ή μπες με κωδικό στο email.',
    signInFailed: 'Η σύνδεση απέτυχε.',
    signUpHint: 'Για αθλητές: φτιάξε λογαριασμό και μετά άνοιξε τον σύνδεσμο που σου έστειλε το γυμναστήριο.',
    signUpFailed: 'Ο λογαριασμός δεν δημιουργήθηκε.',
    signUpCodeSent: 'Στείλαμε κωδικό επιβεβαίωσης στο {{email}}. Αν το email έχει σύνδεσμο αντί για κωδικό, άνοιξέ τον σε αυτό το κινητό.',
    nameRequired: 'Γράψε το όνομά σου.',
    alreadyRegistered: 'Υπάρχει ήδη λογαριασμός με αυτό το email. Πάτα «Σύνδεση».',
    weakPassword: 'Ο κωδικός είναι πολύ εύκολος. Διάλεξε μεγαλύτερο.',
    emailNotConfirmed: 'Το email δεν έχει επιβεβαιωθεί ακόμα. Άνοιξε το email επιβεβαίωσης και ξαναδοκίμασε.',
    signupDisabled: 'Οι νέες εγγραφές είναι κλειστές. Ζήτα από το γυμναστήριο να σε προσθέσει.',
    useEmailCode: 'Σύνδεση με κωδικό στο email',
    usePassword: 'Σύνδεση με κωδικό πρόσβασης',
    demoTitle: 'Λειτουργία επίδειξης',
    demoBody:
      'Δεν έχει ρυθμιστεί διακομιστής, οπότε η εφαρμογή τρέχει με δεδομένα-δείγμα αποθηκευμένα μόνο σε αυτή τη συσκευή. Μπορείς να τη δοκιμάσεις κανονικά.',
    demoEnter: 'Είσοδος στην εφαρμογή',
    emailRequired: 'Γράψε το email σου.',
    emailInvalid: 'Αυτό δεν μοιάζει με διεύθυνση email.',
    codeRequired: 'Γράψε τον 6ψήφιο κωδικό.',
    codeHint: 'Ο κωδικός ισχύει για λίγα λεπτά. Κοίτα και τα ανεπιθύμητα.',
    codeInvalid: 'Ο κωδικός δεν είναι σωστός. Έλεγξε τα ψηφία ή ζήτα νέον.',
    codeExpired: 'Ο κωδικός έληξε. Ζήτα νέον κωδικό.',
    codeResent: 'Στάλθηκε νέος κωδικός.',
    rateLimited: 'Πολλές προσπάθειες. Περίμενε ένα λεπτό και ξαναδοκίμασε.',
    offline: 'Δεν υπάρχει σύνδεση με τον διακομιστή. Έλεγξε το δίκτυο και δοκίμασε ξανά.',
    sendFailed: 'Ο κωδικός δεν στάλθηκε.',
    verifyFailed: 'Η επιβεβαίωση απέτυχε.',
  },

  join: {
    title: 'Είσοδος σε γυμναστήριο',
    subtitle: 'Ο σύνδεσμος πρόσκλησης σε βάζει στην ομάδα ενός γυμναστηρίου.',
    codeLabel: 'Κωδικός πρόσκλησης',
    submit: 'Είσοδος',
    invalid: 'Μη έγκυρος ή ληγμένος κωδικός.',
    linkReceived: 'Ο κωδικός πρόσκλησης παραλήφθηκε από τον σύνδεσμο.',
    linkStripped: 'Αφαιρέθηκε αμέσως από τη γραμμή διευθύνσεων.',
    noSecret: 'Ο σύνδεσμος δεν περιέχει κωδικό πρόσκλησης.',
    signInFirst: 'Συνδέσου πρώτα με το email σου και μετά ξαναπάτα τον σύνδεσμο.',
    held: 'Ο κωδικός φυλάσσεται σε αυτή την καρτέλα μέχρι να συνδεθείς.',
    codeHint: 'Αν ο σύνδεσμος άνοιξε σε άλλο πρόγραμμα περιήγησης, επικόλλησε εδώ τον κωδικό από το τέλος του — ό,τι ακολουθεί το #.',
    codeRequired: 'Επικόλλησε τον κωδικό πρόσκλησης.',
    joined: 'Μπήκες στην ομάδα',
    joinedBody: 'Ο λογαριασμός σου είναι πλέον μέλος του γυμναστηρίου. Κάθε τι που καταγράφεις θα φέρει το όνομά σου.',
    already: 'Είσαι ήδη μέλος αυτού του γυμναστηρίου.',
    /** `redeem_invite` δίνει έναν και μόνο λόγο αποτυχίας, επίτηδες. Λέμε τι μπορεί να φταίει
        και ποια είναι η κίνηση που λύνει και τις τέσσερις περιπτώσεις. */
    invalidHint:
      'Ο σύνδεσμος μπορεί να έχει λήξει, να ανακλήθηκε, να χρησιμοποιήθηκε ήδη ή να αφορά άλλο email. Ζήτα νέα πρόσκληση από τον ιδιοκτήτη του γυμναστηρίου.',
    athleteInstead: 'Είσαι αθλητής; Άνοιξε τον σύνδεσμο του γυμναστηρίου',
  },

  /** Google and Microsoft send the athlete back here. */
  authCallback: {
    working: 'Ολοκλήρωση σύνδεσης…',
    failed: 'Η σύνδεση δεν ολοκληρώθηκε',
    failedBody:
      'Ο σύνδεσμος έληξε ή άνοιξε σε άλλο πρόγραμμα περιήγησης από αυτό που ξεκίνησε τη σύνδεση. Ξεκίνα ξανά από την αρχή, στο ίδιο κινητό.',
    back: 'Πίσω στη σύνδεση',
  },

  /** The athlete's link: /welcome#invite=… */
  welcome: {
    title: 'Καλώς ήρθες',
    subtitle: 'Το πρόγραμμά σου και η πρόοδός σου, όπως τα γράφουν οι προπονητές σου.',
    linkReceived: 'Ο σύνδεσμος από το γυμναστήριο παραλήφθηκε.',
    signInFirst: 'Συνδέσου με Google, Microsoft ή email — ή φτιάξε λογαριασμό. Ο σύνδεσμος σε περιμένει σε αυτή την καρτέλα.',
    linkAs: 'Θα συνδεθεί με τον λογαριασμό {{email}}.',
    noLink: 'Δεν έχεις ανοίξει ακόμα σύνδεσμο από το γυμναστήριο.',
    noLinkHint:
      'Το γυμναστήριο σού στέλνει έναν προσωπικό σύνδεσμο (Viber, WhatsApp ή email). Άνοιξέ τον σε αυτό το κινητό, ή επικόλλησε εδώ τον κωδικό του.',
    signInOrUp: 'Σύνδεση ή εγγραφή',
    submit: 'Δες το πρόγραμμά μου',
    codeLabel: 'Κωδικός συνδέσμου',
    codeRequired: 'Επικόλλησε τον κωδικό από τον σύνδεσμο.',
    invalid: 'Ο σύνδεσμος δεν ισχύει.',
    /** One failure for every cause, as with a trainer's invite; say what fixes all of them. */
    invalidHint:
      'Μπορεί να έληξε, να αντικαταστάθηκε από νεότερο, να χρησιμοποιήθηκε ήδη ή να αφορά άλλο email. Ζήτα νέο σύνδεσμο από το γυμναστήριο.',
    staffTitle: 'Αυτός ο σύνδεσμος είναι για τον αθλητή',
    staffBody:
      'Είσαι συνδεδεμένος ως προσωπικό του γυμναστηρίου, οπότε δεν τον ξοδέψαμε. Στείλε τον στον αθλητή όπως είναι.',
    openSheet: 'Άνοιγμα του προγράμματός μου',
    notYou: 'Δεν είσαι εσύ; Αποσύνδεση',
    trainerInstead: 'Είσαι προπονητής; Πρόσκληση ομάδας',
  },

  /** The athlete's own panel. */
  portal: {
    programNone: 'Ο προπονητής σου δεν σου έχει δώσει πρόγραμμα ακόμα.',
    programOrder: 'Σειρά ημερών',
    programNext: 'Επόμενη',
    programEmptyDay: 'Χωρίς ασκήσεις ακόμα.',
    title: 'Το πρόγραμμά μου',
    account: 'Λογαριασμός',
    lastWorkout: 'Τελευταία προπόνηση',
    gym: 'Γυμναστήριο',
    plan: 'Πρόγραμμα',
    coach: 'Προπονητής: {{name}}',
    noSessionsHint: 'Οι προπονήσεις σου εμφανίζονται εδώ μόλις τις καταγράψει ο προπονητής σου.',
    loadFailed: 'Το πρόγραμμα δεν φορτώθηκε',
    loadFailedHint: 'Έλεγξε τη σύνδεση και δοκίμασε ξανά.',
    noAccess: 'Δεν έχεις πρόσβαση σε πρόγραμμα',
    noAccessHint: 'Το γυμναστήριο αφαίρεσε την πρόσβαση ή δεν την έχει δώσει ακόμα. Ζήτα νέο σύνδεσμο.',
    notInstalled: 'Οι λογαριασμοί αθλητών δεν έχουν ενεργοποιηθεί ακόμα στο γυμναστήριο.',
    sessionMissing: 'Η προπόνηση δεν βρέθηκε',
    backToSheet: 'Πίσω στο πρόγραμμα',
    emptySession: 'Καμία άσκηση σε αυτή την προπόνηση',
    unknownExercise: 'Άσκηση',
    setsOf: 'Σετ: {{name}}',
    demoAsAthlete: 'Δες την εφαρμογή ως αθλητής',
    demoAsAthleteHint: 'Αυτό βλέπει ένας αθλητής όταν του στείλεις σύνδεσμο: τις δικές του προπονήσεις και την πρόοδό του, χωρίς τις σημειώσεις της ομάδας.',
    demoBack: 'Πίσω στο προσωπικό',
    demoBackHint: 'Επίδειξη: βλέπεις την εφαρμογή όπως ένας αθλητής.',
  },

  /** Staff side: does this athlete have an account? */
  athleteAccess: {
    title: 'Εφαρμογή αθλητή',
    none: 'Ο αθλητής δεν έχει πρόσβαση στην εφαρμογή.',
    pending: 'Έχει σταλεί σύνδεσμος — ισχύει έως {{date}}.',
    linked: 'Βλέπει το πρόγραμμά του ως {{email}}.',
    unknown: 'Η κατάσταση δεν φορτώθηκε.',
    notInstalled: 'Οι λογαριασμοί αθλητών δεν έχουν ενεργοποιηθεί ακόμα (λείπει το 015).',
    send: 'Στείλε σύνδεσμο στον αθλητή',
    sendNew: 'Στείλε νέο σύνδεσμο',
    ownerOnly: 'Μόνο ο ιδιοκτήτης στέλνει ή αφαιρεί πρόσβαση αθλητή.',
    sendTitle: 'Σύνδεσμος για {{name}}',
    explain:
      'Ο αθλητής θα βλέπει τις προπονήσεις και την πρόοδό του — όχι τις σημειώσεις της ομάδας, όχι άλλους αθλητές. Ένας νέος σύνδεσμος ακυρώνει τον προηγούμενο.',
    emailLabel: 'Email αθλητή (προαιρετικό)',
    emailHint: 'Αν το γράψεις, ο σύνδεσμος δουλεύει μόνο για αυτό το email. Άφησέ το κενό αν δεν ξέρεις με ποιο θα συνδεθεί.',
    create: 'Δημιουργία συνδέσμου',
    created: 'Ο σύνδεσμος είναι έτοιμος',
    onceWarning: 'Δεν θα ξαναεμφανιστεί. Αν χαθεί, στείλε νέο — ο παλιός παύει να ισχύει.',
    share: 'Αποστολή…',
    shareText: 'Το πρόγραμμά σου στο γυμναστήριο, {{name}}:',
    qr: 'QR πρόσκλησης αθλητή',
    qrHint: 'Ο αθλητής το σκανάρει με την κάμερα του κινητού του.',
    mail: 'Αποστολή με email',
    mailSubject: 'Η πρόσκλησή σου στο {{brand}}',
    mailBody:
      'Γεια σου {{name}},\n\nΆνοιξε τον σύνδεσμο και φτιάξε λογαριασμό για να βλέπεις τις προπονήσεις και την πρόοδό σου:\n{{link}}\n\nΟ σύνδεσμος είναι προσωπικός και δουλεύει μία φορά. Μετά συνδέεσαι με τα δικά σου στοιχεία.\n\nΓια να βάλεις την εφαρμογή στο κινητό σου:\n{{install}}\n\n{{brand}}',
    sendFailed: 'Ο σύνδεσμος δεν δημιουργήθηκε. Δοκίμασε ξανά.',
    revoke: 'Αφαίρεση πρόσβασης',
    revokeHint: 'Ο αθλητής σταματά να βλέπει το πρόγραμμά του αμέσως. Δεν σβήνεται τίποτα· ένας νέος σύνδεσμος τον ξαναφέρνει.',
    revokeFailed: 'Η πρόσβαση δεν αφαιρέθηκε. Δοκίμασε ξανά.',
  },

  /** The account itself, on either panel. */
  account: {
    changePassword: 'Αλλαγή κωδικού πρόσβασης',
    newPassword: 'Νέος κωδικός',
    repeatPassword: 'Ξανά ο νέος κωδικός',
    passwordMismatch: 'Οι δύο κωδικοί διαφέρουν.',
    passwordChanged: 'Ο κωδικός άλλαξε.',
    passwordFailed: 'Ο κωδικός δεν άλλαξε. Δοκίμασε ξανά.',
    delete: 'Διαγραφή λογαριασμού',
    deleteTitle: 'Διαγραφή λογαριασμού — δεν αναιρείται',
    deleteOwner:
      'Είσαι ο ιδιοκτήτης: ο λογαριασμός διαγράφεται μόνο αφού δώσεις την ιδιοκτησία σε άλλο μέλος, στην Ομάδα. Αλλιώς κανείς δεν μπορεί πια να διαχειριστεί το γυμναστήριο.',
    deleteTrainer:
      'Ο λογαριασμός και το email σου διαγράφονται. Το όνομά σου μένει στις προπονήσεις που κατέγραψες, γιατί είναι μέρος του αρχείου του γυμναστηρίου.',
    deleteAthlete:
      'Ο λογαριασμός σου διαγράφεται και δεν θα βλέπεις πια το πρόγραμμά σου. Οι προπονήσεις σου μένουν στο αρχείο του γυμναστηρίου· για τη διαγραφή τους απευθύνσου στο γυμναστήριο.',
    deleteConfirmWord: 'ΔΙΑΓΡΑΦΗ',
    deleteSubmit: 'Οριστική διαγραφή',
    deleteOwnerRefused: 'Δώσε πρώτα την ιδιοκτησία σε άλλο μέλος της ομάδας.',
    deleteUnavailable: 'Η διαγραφή δεν είναι ακόμα διαθέσιμη σε αυτό το γυμναστήριο. Ζήτησέ τη από τον ιδιοκτήτη.',
    deleteFailed: 'Η διαγραφή απέτυχε. Δοκίμασε ξανά.',
  },

  legal: {
    privacyLink: 'Πολιτική απορρήτου',
  },

  /** The service worker found a newer build. */
  update: {
    ready: 'Υπάρχει νέα έκδοση της εφαρμογής.',
    apply: 'Ανανέωση',
    waiting: 'Θα ανανεωθεί μόλις σταλούν όσα περιμένουν στην ουρά.',
  },

  history: {
    view: 'Προβολή ιστορικού',
    viewList: 'Λίστα',
    viewMonth: 'Μήνας',
    calendar: 'Ημερολόγιο',
    inProgress: 'σε εξέλιξη',
    lastThree: 'Τελευταίες 3 προπονήσεις',
    moreExercises: '+{{n}} ακόμα',
    nextMonth: 'Επόμενος μήνας',
    previousMonth: 'Προηγούμενος μήνας',
    openDay: 'άνοιγμα της προπόνησης',
    weekdays: 'Δ,Τ,Τ,Π,Π,Σ,Κ',
    workout: 'Προπόνηση',
    writtenBy: 'Γράφτηκε από {{name}}.',
  },

  programs: {
    title: 'Προγράμματα',
    addDay: 'Προσθήκη ημέρας',
    addExercise: 'Προσθήκη άσκησης',
    allAthletes: 'Όλοι οι αθλητές',
    badAmount: 'Οι επαναλήψεις ή τα δευτερόλεπτα θέλουν θετικό ακέραιο.',
    badKilos: 'Τα κιλά δεν διαβάζονται — γράψε π.χ. 62,5.',
    badOrder: 'Γράψε τη σειρά των ημερών, π.χ. 1-2-3.',
    badSets: 'Τα σετ είναι από 1 έως 20.',
    changeOrder: 'Αλλαγή σειράς ημερών',
    choose: 'Πρόγραμμα του αθλητή',
    copyFrom: 'Ξεκίνα από (προαιρετικά)',
    copyFromHint: 'Παλιά προπόνηση: γίνεται η Ημέρα 1, με το καλύτερο σετ ως στόχο. Πρόγραμμα: αντιγράφεται, για να αλλάξεις τα κιλά.',
    pastWorkouts: 'Προπονήσεις του αθλητή',
    create: 'Δημιουργία',
    day: 'Ημέρα',
    dayRemoved: 'Η ημέρα αφαιρέθηκε',
    empty: 'Κανένα πρόγραμμα ακόμα',
    emptyHint: 'Ο ιδιοκτήτης γράφει πρόγραμμα για έναν αθλητή ή γενικό, για όλους.',
    forWhom: 'Για ποιον',
    itemRemoved: 'Η άσκηση αφαιρέθηκε',
    manage: 'Επεξεργασία προγραμμάτων',
    name: 'Όνομα',
    namePlaceholder: 'Πρόγραμμα Α',
    nameRequired: 'Γράψε όνομα για το πρόγραμμα.',
    new: 'Νέο πρόγραμμα',
    nextDay: 'Η επόμενη προπόνηση προτείνει: {{day}}',
    noItems: 'Καμία άσκηση ακόμα.',
    inUse: 'σε χρήση',
    next: 'η επόμενη',
    startWorkout: 'Προπόνηση: {{day}}',
    startFailed: 'Η προπόνηση δεν ξεκίνησε. Δοκίμασε ξανά.',
    noSuchDay: 'Το πρόγραμμα δεν έχει Ημέρα {{day}}.',
    noneAssigned: 'Δεν ακολουθεί πρόγραμμα.',
    notInstalled: 'Τα προγράμματα δεν έχουν ενεργοποιηθεί ακόμα',
    notInstalledHint: 'Λείπει το 013 στη βάση. Μόλις επικολληθεί, εμφανίζονται εδώ.',
    order: 'Σειρά ημερών',
    orderHint: 'π.χ. 1-2-3 ή 1-2-1-3',
    ownerOnly: 'Μόνο ο ιδιοκτήτης γράφει και αναθέτει προγράμματα.',
    removeItem: 'Αφαίρεση άσκησης',
    removed: 'Το πρόγραμμα αφαιρέθηκε',
    sets: 'Σετ',
    startEmpty: 'Κενό, με Ημέρα 1',
    general: 'γενικό',
    generalOption: 'Γενικό πρόγραμμα (για όλους)',
    generalTitle: 'Γενικά προγράμματα',
    view: 'Δες τα προγράμματα',
    writeFailed: 'Δεν γράφτηκε. Μόνο ο ιδιοκτήτης αλλάζει προγράμματα.',
  },

  share: {
    title: 'Κοινοποίηση προόδου',
    activeFor: 'Ενεργός σύνδεσμος για: {{period}}.',
    changePeriod: 'Αλλαγή περιόδου',
    create: 'Δημιουργία συνδέσμου',
    failed: 'Ο σύνδεσμος δεν γράφτηκε. Δοκίμασε ξανά.',
    from: 'Από',
    to: 'Έως',
    gone: 'Ο σύνδεσμος δεν ισχύει',
    goneHint: 'Ίσως ανακλήθηκε. Ζήτα νέο από το γυμναστήριο.',
    link: 'Σύνδεσμος',
    none: 'Δεν υπάρχει σύνδεσμος. Ο αθλητής ή ένας γονιός βλέπει την πρόοδο χωρίς σύνδεση, για την περίοδο που διαλέγεις.',
    pageTitle: 'Πρόοδος',
    period: 'Περίοδος',
    pickRange: 'Διάλεξε από ποια μέρα έως ποια.',
    qr: 'QR του συνδέσμου',
    rangeBackwards: 'Η αρχή είναι μετά το τέλος.',
    revoke: 'Ανάκληση συνδέσμου',
    revokeHint: 'Ο σύνδεσμος σταματά να ανοίγει αμέσως. Ένας νέος έχει άλλη διεύθυνση.',
    period_1m: 'Μήνας',
    period_3m: '3 μήνες',
    period_6m: '6 μήνες',
    period_1y: 'Χρόνος',
    period_custom: 'Από–έως',
  },

  athletes: {
    title: 'Αθλητές',
    searchPlaceholder: 'Αναζήτηση αθλητών',
    add: 'Νέος αθλητής',
    empty: 'Κανένας αθλητής ακόμα',
    emptyHint: 'Πάτα + για να προσθέσεις τον πρώτο.',
    lastSession: 'Τελευταία',
    noPrevious: 'Ποτέ',
    open: 'Άνοιγμα',
    noMatches: 'Καμία αντιστοιχία',
    /** Says out loud that accents are optional — half the roster is typed without them. */
    noMatchesHint: 'Δοκίμασε μέρος του επωνύμου. Η αναζήτηση αγνοεί τόνους.',
    clearSearch: 'Καθαρισμός αναζήτησης',
    recency: {
      today: 'Σήμερα',
      week: 'Τις τελευταίες 7 μέρες',
      month: 'Τον τελευταίο μήνα',
      longAgo: 'Πάνω από μήνα',
      never: 'Χωρίς προπόνηση ακόμα',
    },
  },

  athlete: {
    goal: 'Στόχος',
    memberSince: 'Μέλος από',
    assignedCoach: 'Ανατεθειμένος προπονητής',
    coach: 'Προπονητής',
    assignCoach: 'Ανάθεση προπονητή',
    assignHint: 'Ο ιδιοκτήτης αναθέτει προπονητή σε κάθε μέλος.',
    briefing: 'Ενημέρωση',
    planPhase: 'Φάση',
    planFocus: 'Εστίαση',
    pinnedNotes: 'Καρφιτσωμένες σημειώσεις',
    history: 'Ιστορικό',
    thisWeek: 'Αυτή την εβδομάδα',
    newSession: 'Νέα προπόνηση',
    noSessionsYet: 'Καμία προπόνηση ακόμα',
    startFirst: 'Ξεκίνα την πρώτη προπόνηση',
    edit: 'Επεξεργασία αθλητή',
    deleteConfirm: 'Διαγραφή αθλητή και προπονήσεων;',
    statSessions: 'Προπονήσεις',
    lastSessionTitle: 'Τελευταία προπόνηση',
    notFound: 'Ο αθλητής δεν βρέθηκε',
    notFoundHint: 'Ίσως διαγράφηκε ή ο σύνδεσμος είναι λάθος.',
    openLog: 'Άνοιγμα προπόνησης',
    archive: 'Διαγραφή αθλητή',
    deleteExplain: 'Ο αθλητής φεύγει από τη λίστα. Το ιστορικό του μένει καταγεγραμμένο.',
    noCoach: 'Χωρίς προπονητή',
    phone: 'Τηλέφωνο',
  },

  log: {
    openWorkouts: 'Ανοιχτές προπονήσεις',
    addAthleteTab: 'Αθλητής',
    addAthleteTitle: 'Προσθήκη αθλητή στο περσοναλ',
    addAthleteHint: 'Κάθε αθλητής παίρνει τη δική του προπόνηση, στο δικό του φύλλο. Εναλλάσσεσαι από τις καρτέλες.',
    closeWorkoutTab: 'Κλείσιμο καρτέλας: {{name}}',
    addSuperset: 'Super set',
    doneExercise: 'Τέλος άσκησης',
    forGroup: 'Για ποια μυϊκή ομάδα',
    fromOld: 'Από {{day}}',
    loadOldDay: 'Φόρτωσε από παλιά προπόνηση',
    loadOldDayHint: 'Οι ασκήσεις μπαίνουν με τα ίδια όργανα, μυϊκές ομάδες και super set. Κανένα σετ δεν σημειώνεται· κάθε σετ ξεκινά από το αντίστοιχο της παλιάς μέρας.',
    loadThis: 'Φόρτωσε αυτή',
    measure: 'Μέτρηση',
    measureReps: 'Επαναλήψεις',
    measureTime: 'Χρόνος',
    fromProgram: 'Από πρόγραμμα',
    pickProgramDay: 'Διάλεξε προπόνηση',
    noLoad: 'Χωρίς βάρος',
    noOldDays: 'Καμία προπόνηση τον τελευταίο χρόνο.',
    round: 'Καταχώρηση γύρου',
    sameRound: 'Ίδιος γύρος',
    startDay: 'Ξεκίνα αυτή τη μέρα',
    superset: 'Super set',
    target: 'Στόχος',
    tool: 'Όργανο',
    unfold: 'άνοιγμα',
    title: 'Καταγραφή',
    workoutTitle: 'Τίτλος προπόνησης',
    sessionNotes: 'Σημειώσεις προπόνησης',
    /** Two author fields, never one: who typed it, and whose session it was. */
    loggedBy: 'Καταγραφή από',
    creditedTo: 'Χρεώνεται σε',
    category: 'Κατηγορία',
    exercise: 'Άσκηση',
    set: 'Σετ',
    kg: 'Κιλά',
    reps: 'Επαν.',
    seconds: 'Δευτ.',
    meters: 'Μέτρα',
    rpe: 'RPE',
    addSet: 'Προσθήκη σετ',
    repeatLast: 'Επανάληψη',
    addExercise: 'Προσθήκη άσκησης',
    removeExercise: 'Αφαίρεση',
    totalVolume: 'Όγκος',
    totalSets: 'Σετ',
    workingSets: 'σετ εργασίας',
    rest: 'Ξεκούραση',
    restTimer: 'Χρονόμετρο',
    finish: 'Ολοκλήρωση',
    live: 'Σε εξέλιξη',
    lastTime: 'Τελευταία φορά',
    before: 'Πριν',
    saveAsProgram: 'Ως πρόγραμμα',
    saveWhere: 'Πού;',
    newProgram: 'Νέο πρόγραμμα',
    newDayIn: '{{day}} στο «{{program}}»',
    saveAsProgramHint: 'Κάθε άσκηση μπαίνει με τα σετ που έγιναν και το καλύτερο σετ ως στόχο.',
    savedAsProgram_one: 'Αποθηκεύτηκε: {{day}} στο «{{program}}» ({{count}} άσκηση).',
    savedAsProgram_other: 'Αποθηκεύτηκε: {{day}} στο «{{program}}» ({{count}} ασκήσεις).',
    /** Beside «Τελευταία φορά»: a stall the coach should see before loading the same bar again. */
    sameLoad_one: '({{count}} προπόνηση στα {{kg}})',
    sameLoad_other: '({{count}} προπονήσεις στα {{kg}})',
    topSet: 'Κορυφαίο σετ',
    personalRecord: 'PR',
    currentSession: 'Τρέχουσα προπόνηση',
    editWorkout: 'Επεξεργασία προπόνησης',
    deleteWorkout: 'Διαγραφή προπόνησης',
    cancelWorkout: 'Ακύρωση προπόνησης',
    cancelShort: 'Ακύρωση',
    workoutDeleted: 'Η προπόνηση διαγράφηκε',
    workoutCancelled: 'Η προπόνηση ακυρώθηκε',
    removeFailed: 'Η προπόνηση δεν διαγράφηκε. Δοκίμασε ξανά.',
    restoreFailed: 'Η επαναφορά δεν έγινε. Δοκίμασε ξανά.',
    edited: 'Η προπόνηση ενημερώθηκε',
    editFailed: 'Η προπόνηση δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    creditedAsLogged: '{{name}} — όπως καταχωρήθηκε',
    creditedHint: 'Ποιανού προπόνηση ήταν. Ποιος την πληκτρολόγησε δεν αλλάζει.',
    /** "Ίδιο με πριν" is the one-tap path: it clones the previous set without opening the pad. */
    sameAsPrevious: 'Ίδιο με πριν',
    minutes: 'Λεπτά',
    noExercises: 'Καμία άσκηση ακόμα',
    noExercisesHint: 'Πρόσθεσε την πρώτη άσκηση της προπόνησης.',
    noSets: 'Κανένα σετ ακόμα',
    firstTime: 'Πρώτη φορά σε αυτή την άσκηση',
    setNumber: 'Σετ {{number}}',
    editValue: '{{field}} — {{exercise}}',
    thisSession: 'Σε αυτή την προπόνηση',
    setDeleted: 'Το σετ διαγράφηκε',
    exerciseRemoved: 'Η άσκηση αφαιρέθηκε',
    removeBlocked: 'Διάγραψε πρώτα τα σετ',
    sessionMissing: 'Η προπόνηση δεν βρέθηκε',
    sessionMissingHint: 'Ίσως διαγράφηκε από άλλον προπονητή.',
    finished: 'Ολοκληρώθηκε',
    finishTitle: 'Ολοκλήρωση προπόνησης',
    /** Finishing is not a lock. Say so, or a coach retypes the last set on paper. */
    finishHint: 'Μπορείς να προσθέσεις σετ και μετά την ολοκλήρωση.',
    sessionFinished: 'Η προπόνηση ολοκληρώθηκε',
    finishFailed: 'Η προπόνηση δεν έκλεισε. Δοκίμασε ξανά.',
    howDidItGo: 'Πώς πήγε;',
    optional: 'Προαιρετικό',
    noteForNext: 'Σημείωση για τον επόμενο',
    notePlaceholder: 'Τι πρέπει να ξέρει ο επόμενος προπονητής;',
    pinNote: 'Καρφίτσωμα στην κορυφή',
    quickIncrease: 'Αύξησε',
    quickHold: 'Κράτα',
    quickPain: 'Ανέφερε πόνο',
    quickIncreaseText: 'Αύξησε 2,5 kg την επόμενη φορά.',
    quickHoldText: 'Κράτα το ίδιο βάρος, δούλεψε την τεχνική.',
    quickPainText: 'Ανέφερε πόνο — έλεγξε πριν φορτώσεις.',
    restIdle: 'Χωρίς χρονόμετρο',
    restStart: 'Ξεκούραση {{seconds}} δευτ.',
    restExtend: '+15 δευτ.',
    restStop: 'Σταμάτα',
    restRemaining: 'Υπόλοιπο ξεκούρασης',
  },

  picker: {
    title: 'Επιλογή άσκησης',
    searchOrType: 'Αναζήτηση ή πληκτρολόγησε άσκηση…',
    noMatches: 'Καμία αντιστοιχία',
    addCustomHint: 'Πρόσθεσέ τη ως δική σου άσκηση',
    create: 'Δημιουργία',
    recent: 'Πρόσφατες',
    allExercises: 'Όλες οι ασκήσεις',
    createTitle: 'Νέα άσκηση',
    /** The Greek name is the required one; English is the courtesy. */
    createHint: 'Το ελληνικό όνομα είναι υποχρεωτικό.',
  },

  library: {
    sections: 'Ενότητες βιβλιοθήκης',
    title: 'Βιβλιοθήκη ασκήσεων',
    add: 'Νέα άσκηση',
    category: 'Κατηγορία',
    equipment: 'Εξοπλισμός',
    allEquipment: 'Όλα',
    /** One name, in English: the gym's own list (011) is written that way, and one language is
        one namespace for "is this a duplicate". */
    name: 'Όνομα άσκησης',
    nameHint: 'Στα αγγλικά, όπως όλος ο κατάλογος του γυμναστηρίου — π.χ. Cable Lateral Raise.',
    setKind: 'Τύπος σετ',
    defaultRest: 'Προεπιλεγμένη ξεκούραση',
    archived: 'Αρχειοθετημένη',
    deleteConfirm: 'Διαγραφή άσκησης;',
    subtitle: 'Ο κοινός κατάλογος και οι δικές σας ασκήσεις, μαζί.',
    searchPlaceholder: 'Αναζήτηση άσκησης',
    noMatches: 'Καμία άσκηση δεν ταιριάζει',
    noMatchesHint: 'Η αναζήτηση αγνοεί τόνους. Δοκίμασε λιγότερα γράμματα ή άλλαξε φίλτρο.',
    empty: 'Ο κατάλογος είναι άδειος',
    emptyHint: 'Πάτα «Νέα άσκηση» για να προσθέσεις την πρώτη.',
    /** Which rows this gym may change and which belong to everyone. A trainer who does not
        know the difference tries to archive a shared row and reads the refusal as a bug. */
    shared: 'Κοινός κατάλογος',
    own: 'Δική μας',
    source: 'Προέλευση',
    showArchived: 'Και οι αρχειοθετημένες',
    archiveAction: 'Αρχειοθέτηση άσκησης',
    archiveHint:
      'Φεύγει από τη λίστα και από τον επιλογέα. Οι παλιές προπονήσεις που τη χρησιμοποιούν μένουν ανέπαφες — γι᾽ αυτό αρχειοθετούμε αντί να διαγράφουμε.',
    archiveOneWay: 'Η αρχειοθέτηση δεν αναιρείται μέσα από την εφαρμογή.',
    archiveConfirm: 'Αρχειοθέτηση;',
    archiveDone: 'Η άσκηση αρχειοθετήθηκε.',
    archiveFailed: 'Η αρχειοθέτηση δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    sharedLocked: 'Ο κοινός κατάλογος ανήκει σε όλα τα γυμναστήρια και δεν αλλάζει από εδώ.',
    createTitle: 'Νέα άσκηση',
    createSubmit: 'Προσθήκη άσκησης',
    nameRequired: 'Γράψε το όνομα της άσκησης.',
    createFailed: 'Η άσκηση δεν αποθηκεύτηκε. Ίσως υπάρχει ήδη άσκηση με αυτό το όνομα.',
    createDone: 'Η άσκηση προστέθηκε.',
    loadFailed: 'Ο κατάλογος ασκήσεων δεν φορτώθηκε.',
    restSeconds: '{{seconds}} δευτ.',
    /** The archive is soft, so the way back is an undo — but only where the repository can
        genuinely restore the row. Where it cannot, the screen keeps the confirm and says
        `archiveOneWay` instead of offering a button that does nothing. */
    archiveUndone: 'Η άσκηση επανήλθε.',
    archiveUndoFailed: 'Η επαναφορά δεν έγινε — η άσκηση παραμένει αρχειοθετημένη.',
    restoreAction: 'Επαναφορά άσκησης',
  },

  team: {
    tabsLabel: 'Ενότητες ομάδας',
    tabMembers: 'Μέλη',
    tabInvites: 'Προσκλήσεις',
    tabActivity: 'Δραστηριότητα',
    title: 'Ομάδα',
    roster: 'Σύνθεση',
    invite: 'Πρόσκληση προπονητή',
    inviteEmail: 'Email προπονητή',
    sendInvite: 'Αποστολή',
    pendingInvites: 'Εκκρεμείς προσκλήσεις',
    noPending: 'Καμία εκκρεμής πρόσκληση',
    inviteCode: 'Κωδικός',
    copyLink: 'Αντιγραφή συνδέσμου',
    linkCopied: 'Ο σύνδεσμος αντιγράφηκε',
    /** The secret exists once, in the response that mints it. Say so where it is shown. */
    inviteShownOnce: 'Ο σύνδεσμος εμφανίζεται μία μόνο φορά. Αντίγραψέ τον τώρα.',
    invitedBy: 'από',
    revoke: 'Ανάκληση',
    removeConfirm: 'Διαγραφή προπονητή;',
    lastOwner: 'Πρέπει να μείνει ένας ιδιοκτήτης.',
    subtitle: 'Ποιος γράφει στο φύλλο του γυμναστηρίου.',
    loadFailed: 'Η ομάδα δεν φορτώθηκε.',
    ownerOnly: 'Μόνο ο ιδιοκτήτης',
    ownerOnlyHint:
      'Μόνο ο ιδιοκτήτης προσκαλεί προπονητές, αλλάζει ρόλους και αφαιρεί μέλη. Μπορείς να καταγράφεις προπονήσεις για κάθε αθλητή του γυμναστηρίου.',
    inviteRole: 'Ρόλος στο γυμναστήριο',
    inviteLink: 'Σύνδεσμος πρόσκλησης',
    inviteCreated: 'Η πρόσκληση δημιουργήθηκε',
    /** The server stores sha256(secret). There is no second read, so the copy has to say it
        before the coach closes the sheet, not after. */
    inviteOnceWarning:
      'Ο διακομιστής κρατά μόνο τη σύνοψή του. Αυτή είναι η μοναδική φορά που εμφανίζεται — αν χαθεί, ανακάλεσε την πρόσκληση και φτιάξε νέα.',
    inviteEmailRequired: 'Γράψε το email του προπονητή.',
    inviteEmailInvalid: 'Αυτό δεν μοιάζει με διεύθυνση email.',
    inviteFailed: 'Η πρόσκληση δεν δημιουργήθηκε. Χρειάζεται σύνδεση με τον διακομιστή.',
    copyFailed: 'Ο browser δεν επέτρεψε την αντιγραφή. Επίλεξε τον σύνδεσμο και αντίγραψέ τον.',
    expires: 'Λήγει {{date}}',
    openInvite: 'Ανοιχτός σύνδεσμος (χωρίς email)',
    revokeDone: 'Η πρόσκληση ανακλήθηκε.',
    revokeFailed: 'Η ανάκληση δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    removeTrainer: 'Αφαίρεση προπονητή',
    removeExplain:
      'Χάνει την πρόσβαση στο γυμναστήριο. Ό,τι έχει καταγράψει μένει στο όνομά του — η ιστορία δεν ξαναγράφεται.',
    removeDone: 'Ο προπονητής αφαιρέθηκε.',
    removeFailed: 'Η αφαίρεση δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    transfer: 'Μεταβίβαση ιδιοκτησίας',
    transferTo: 'Μεταβίβαση σε {{name}}',
    transferChoose: 'Νέος ιδιοκτήτης',
    transferExplain:
      'Ο/Η {{name}} γίνεται ιδιοκτήτης και εσύ γίνεσαι προπονητής. Δεν μπορείς να το αναιρέσεις μόνος σου — μόνο ο νέος ιδιοκτήτης μπορεί να σου δώσει πίσω τον ρόλο.',
    transferConfirmWord: 'ΜΕΤΑΒΙΒΑΣΗ',
    transferTypeHint: 'Γράψε «{{word}}» για να επιβεβαιώσεις.',
    transferMismatch: 'Η λέξη δεν ταιριάζει.',
    transferNoCandidates: 'Δεν υπάρχει άλλο ενεργό μέλος για να αναλάβει το γυμναστήριο.',
    transferDone: 'Η ιδιοκτησία μεταβιβάστηκε.',
    transferFailed: 'Η μεταβίβαση δεν ολοκληρώθηκε. Τίποτα δεν άλλαξε.',
    /** The two-step transfer can land half-applied. Saying so is the only way the ex-owner
        knows the gym now has two owners and who has to fix it. */
    transferHalfDone:
      'Ο/Η {{name}} έγινε ιδιοκτήτης, αλλά ο δικός σου ρόλος δεν άλλαξε. Ζήτησέ του να τον αλλάξει.',
  },

  calendar: {
    title: 'Ημερολόγιο',
    subtitle: 'Προσωπικές προπονήσεις ανά μέλος.',
    schedule: 'Πρόγραμμα',
    newAppointment: 'Νέο ραντεβού',
    editAppointment: 'Ραντεβού',
    scheduleSession: 'Προγραμματισμός',
    sessionType: 'Τύπος',
    duration: 'Διάρκεια',
    chooseAthlete: 'Επιλογή αθλητή',
    chooseCoach: 'Επιλογή προπονητή',
    today: 'Σήμερα',
    upcoming: 'Επερχόμενα',
    nothingScheduled: 'Κανένα ραντεβού',
    nothingScheduledHint: 'Πάτα + για να κλείσεις προπόνηση.',
    markDone: 'Έγινε',
    completed: 'Ολοκληρώθηκε',
    scheduled: 'Προγραμματισμένο',
    startSession: 'Έναρξη',
    week: 'Εβδομάδα',
    previousWeek: 'Προηγούμενη εβδομάδα',
    nextWeek: 'Επόμενη εβδομάδα',
    jumpToToday: 'Μετάβαση στη σημερινή μέρα',
    athlete: 'Αθλητής',
    coach: 'Προπονητής',
    dayEmpty: 'Τίποτα κλεισμένο αυτή τη μέρα',
    openAppointment: 'Άνοιγμα ραντεβού',
    openSession: 'Άνοιγμα',
    deleted: 'Το ραντεβού διαγράφηκε',
    noAthletes: 'Πρόσθεσε πρώτα έναν αθλητή.',
  },

  settings: {
    title: 'Ρυθμίσεις',
    gymName: 'Όνομα γυμναστηρίου',
    gymWorkspace: 'Χώρος γυμναστηρίου',
    timezone: 'Ζώνη ώρας',
    displayUnit: 'Μονάδα βάρους',
    appearance: 'Εμφάνιση',
    theme: 'Θέμα',
    themeSystem: 'Συσκευή',
    themeDaylight: 'Φωτεινό',
    themeSlate: 'Σκούρο',
    language: 'Γλώσσα',
    dataExport: 'Δεδομένα & εξαγωγή',
    exportCsv: 'Εξαγωγή CSV',
    exportJson: 'Εξαγωγή JSON',
    about: 'Σχετικά',
    version: 'Έκδοση',
    ownerOnlyGym: 'Μόνο ο ιδιοκτήτης αλλάζει τα στοιχεία του γυμναστηρίου.',
    gymNameRequired: 'Το γυμναστήριο χρειάζεται όνομα.',
    gymSaved: 'Αποθηκεύτηκε.',
    gymSaveFailed: 'Το όνομα δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    unitKg: 'kg',
    unitLb: 'lb',
    storageTitle: 'Πού μένουν τα δεδομένα',
    /** Honesty, not a disclaimer: with no server there is nothing to sync, and a coach who
        believes otherwise loses three months of sheets when the browser clears its storage. */
    storageLocalBody:
      'Δεν έχει ρυθμιστεί διακομιστής. Ό,τι καταγράφεις μένει μόνο σε αυτή τη συσκευή και σε αυτόν τον browser — δεν συγχρονίζεται και δεν το βλέπει άλλος προπονητής.',
    storageLocalHint: 'Κάνε εξαγωγή πριν καθαρίσεις τα δεδομένα του browser.',
    storageServerBody:
      'Τα δεδομένα αποθηκεύονται στον διακομιστή του γυμναστηρίου. Ό,τι γράφεις εκτός δικτύου μπαίνει σε ουρά και στέλνεται μόλις επανέλθει η σύνδεση.',
    resetDemo: 'Επαναφορά δεδομένων επίδειξης',
    resetDemoHint:
      'Σβήνει ό,τι έχεις καταγράψει εδώ και ξαναφτιάχνει το γυμναστήριο-δείγμα με τους 5 αθλητές του.',
    resetDemoConfirm: 'Επαναφορά; Ό,τι έγραψες σε αυτή τη συσκευή χάνεται.',
    resetDone: 'Τα δεδομένα επίδειξης επανήλθαν.',
    resetFailed: 'Η επαναφορά απέτυχε.',
    exportCsvHint:
      'Για Excel: UTF-8 με BOM και ερωτηματικό ως διαχωριστικό, ώστε να ανοίγει σε στήλες σε ελληνικά Windows.',
    exportJsonHint: 'Πλήρες αντίγραφο κάθε γραμμής του γυμναστηρίου.',
    exportDone: 'Το αρχείο {{file}} κατέβηκε.',
    exportEmpty: 'Δεν υπάρχει καμία καταγεγραμμένη προπόνηση για εξαγωγή.',
    exportFailed: 'Η εξαγωγή απέτυχε. Δοκίμασε ξανά ή άνοιξε την εφαρμογή εκτός ιδιωτικής περιήγησης.',
    accountDemo: 'Σε λειτουργία επίδειξης δεν υπάρχει λογαριασμός.',
    signOutHint: 'Καθαρίζει τα προσωρινά δεδομένα αυτής της συσκευής.',
    signOutUnsent: 'Αλλαγές που δεν έχουν σταλεί: {{count}}. Αν αποσυνδεθείς τώρα, χάνονται. Βρες σήμα και δοκίμασε ξανά.',
    signOutAnyway: 'Αποσύνδεση, χάσιμο αλλαγών',
    /** Which backend is live, said in words a coach can act on. "Επίδειξη" is not a
        disclaimer here: it is the difference between data that exists in one browser and data
        the gym owns. */
    mode: 'Λειτουργία',
    modeDemo: 'Επίδειξη — μόνο σε αυτή τη συσκευή',
    modeConnected: 'Συνδεδεμένο στον διακομιστή του γυμναστηρίου',
    project: 'Έργο',
    projectUnknown: 'Δεν έχει δηλωθεί διεύθυνση έργου.',
    region: 'Περιοχή',
    /** Said, never guessed: a `*.supabase.co` URL does not carry a region, and a guess here
        would be a data-residency claim nobody checked. */
    regionUnknown: 'Δεν δηλώνεται από τη διεύθυνση του έργου.',
    syncSection: 'Αποθήκευση & αποστολή',
    /** Typed, not tapped: the reset erases everything written on this device, and no toast
        can undo it afterwards. */
    resetTyped: 'Επιβεβαίωση',
    resetConfirmWord: 'ΕΠΑΝΑΦΟΡΑ',
    resetTypeHint: 'Γράψε «{{word}}» για να επιβεβαιώσεις.',
    resetMismatch: 'Η λέξη δεν ταιριάζει.',
  },

  dashboard: {
    pendingInvites_one: '{{count}} εκκρεμής πρόσκληση',
    pendingInvites_other: '{{count}} εκκρεμείς προσκλήσεις',
    manageTeam: 'Διαχείριση ομάδας',
    title: 'Πίνακας',
    tabsLabel: 'Ενότητες πίνακα',
    tabOverview: 'Επισκόπηση',
    tabAthletes: 'Αθλητές',
    tabTeam: 'Ομάδα',
    weekVs: 'Εβδομάδα · πριν {{count}}',
    activeAthletes: 'Ενεργοί αθλητές (30 ημ.)',
    today: 'Ραντεβού σήμερα',
    drifting: 'Χρειάζονται ένα τηλέφωνο',
    gymWeeks: 'Προπονήσεις γυμναστηρίου ανά εβδομάδα',
    driftHint: 'Αθλητές χωρίς προπόνηση για {{days}}+ ημέρες. Η μεγαλύτερη απουσία πρώτη.',
    daysAgo_one: '{{count}} ημέρα',
    daysAgo_other: '{{count}} ημέρες',
    lastOn: 'τελευταία {{date}}',
    never: 'Καμία προπόνηση ακόμα',
    allGood: 'Όλοι οι αθλητές προπονήθηκαν τις τελευταίες δύο εβδομάδες.',
    teamTitle: 'Η ομάδα, τελευταίες 30 ημέρες',
    teamHint: 'Ποιος έγραψε τις προπονήσεις, όπως το λέει κάθε φύλλο.',
    noActivity: 'Καμία προπόνηση αυτόν τον μήνα',
  },

  insights: {
    longestTime: 'Μεγ. χρόνος',
    longestDistance: 'Μεγ. απόσταση',
    tabsLabel: 'Ενότητες αθλητή',
    tabHistory: 'Ιστορικό',
    tabProgress: 'Πρόοδος',
    tabRecords: 'Ρεκόρ',
    tabNotes: 'Σημειώσεις',
    tabProgram: 'Πρόγραμμα',
    tabAccess: 'Πρόσβαση',
    tabHome: 'Αρχική',
    streak: 'Σερί εβδομάδων',
    thisWeek: 'Αυτή την εβδομάδα',
    perWeek: 'Μ.Ο. / εβδομάδα',
    newRecords: 'Ρεκόρ (30 ημέρες)',
    frequency: 'Προπονήσεις ανά εβδομάδα',
    frequencyHint: 'Οι τελευταίες 12 εβδομάδες· η τελευταία στήλη είναι η τρέχουσα.',
    weekSessions: 'Εβδομάδα {{date}}: {{count}}',
    recordsTitle: 'Προσωπικά ρεκόρ',
    recordsHint: 'Η καλύτερη μέρα κάθε άσκησης: εκτιμώμενο 1RM με βάρος, επαναλήψεις χωρίς, χρόνος ή απόσταση για αντοχή.',
    recordsEmpty: 'Κανένα ρεκόρ ακόμα',
    recordSet: '{{kg}} × {{reps}}',
    recordFrom: 'από {{count}} προπονήσεις',
    recent: 'Τελευταία ρεκόρ',
    allRecords: 'Όλα τα ρεκόρ',
    workoutsTotal: 'Σύνολο',
  },

  progress: {
    title: 'Πρόοδος',
    byExercise: 'Ανά άσκηση',
    byBodyPart: 'Ανά μυϊκή ομάδα',
    est1rm: 'Εκτ. 1RM',
    maxReps: 'Μέγ. επαν.',
    best: 'Καλύτερο',
    latest: 'Τρέχον',
    change: 'Μεταβολή',
    volumeShare: 'Κατανομή όγκου',
    trend: 'Τάση',
    needMoreData: 'Κατέγραψε μερικές προπονήσεις για να δεις τάσεις.',
    oneDataPoint: 'Μία προπόνηση — η τάση εμφανίζεται μετά την επόμενη.',
    /** The prototype called this "κατανομή όγκου" while plotting set counts. It plots sets. */
    setShare: 'Σετ ανά μυϊκή ομάδα',
    setShareHint: 'Μετράει σετ, όχι κιλά.',
    weeklyVolume: 'Όγκος ανά εβδομάδα',
    weekOf: 'Εβδομάδα {{date}}',
    noExercises: 'Καμία καταγεγραμμένη άσκηση',
    noExercisesHint: 'Οι τάσεις εμφανίζονται μετά την πρώτη προπόνηση.',
  },

  /**
   * Notes are append-only, and the copy has to say so: a trainer who expects to edit one
   * writes half a correction and leaves the wrong half standing.
   */
  notes: {
    title: 'Σημειώσεις',
    add: 'Προσθήκη σημείωσης',
    placeholder: 'Τι πρέπει να ξέρει ο επόμενος προπονητής;',
    save: 'Καταχώριση',
    pin: 'Καρφίτσωμα',
    pinned: 'Καρφιτσωμένη',
    unpin: 'Ξεκαρφίτσωμα',
    dismiss: 'Απόκρυψη',
    dismissed: 'Αποκρύφθηκε',
    empty: 'Καμία σημείωση ακόμα',
    appendOnly: 'Οι σημειώσεις δεν αλλάζουν. Μια διόρθωση γράφεται ως νέα σημείωση.',
    /** Ten seconds, wet hands, athlete still on the bench. */
    dictationHint: 'Βρεγμένα χέρια; Πάτα το μικρόφωνο στο πληκτρολόγιο και υπαγόρευσέ τη.',
  },

  /**
   * A language is always named in its own language, so these are identical in `en.ts` on
   * purpose. The prototype labelled Greek "GR" — a country code, and the wrong one to boot:
   * the language is ΕΛ (ελληνικά), GR is the country. Nobody switching to Greek reads English.
   */
  language: {
    el: 'Ελληνικά',
    en: 'English',
    elShort: 'ΕΛ',
    enShort: 'EN',
  },

  categories: {
    upper: 'Άνω σώμα',
    lower: 'Κάτω σώμα',
    core: 'Κορμός',
    cardio: 'Αερόβιο',
    mobility: 'Κινητικότητα',
  },

  equipmentTypes: {
    barbell: 'Μπάρα',
    dumbbell: 'Αλτήρες',
    machine: 'Μηχάνημα',
    cable: 'Τροχαλία',
    bodyweight: 'Σωματικό βάρος',
    cardio: 'Αερόβιο',
    kettlebell: 'Kettlebell',
    smith: 'Smith',
    // The gym says these by their English product names, so Greek keeps them as they are.
    ez_bar: 'EZ bar',
    trap_bar: 'Trap bar',
    sandbag: 'Sandbag',
    bosu: 'Bosu',
    box: 'Box',
    equalizer: 'Equalizer',
    small_barbell: 'Μικρή μπάρα',
    other: 'Άλλο',
  },

  /** Named for what a coach measures, because a `bodyweight` set has no kilos to total. */
  setKinds: {
    weight_reps: 'Βάρος × επαναλήψεις',
    bodyweight: 'Σωματικό βάρος',
    duration: 'Χρόνος',
    distance: 'Απόσταση',
  },

  apptTypes: {
    personal: 'Προσωπική',
    assessment: 'Αξιολόγηση',
    group: 'Ομαδικό',
    program: 'Έλεγχος προγράμματος',
  },

  roles: {
    owner: 'Ιδιοκτήτης',
    trainer: 'Προπονητής',
  },

  statuses: {
    invited: 'Προσκλήθηκε',
    active: 'Ενεργός',
    removed: 'Αφαιρέθηκε',
  },

  csv: {
    date: 'Ημερομηνία',
    gym: 'Γυμναστήριο',
    athlete: 'Αθλητής',
    trainer: 'Προπονητής',
    workout: 'Προπόνηση',
    category: 'Κατηγορία',
    exercise: 'Άσκηση',
    set: 'Σετ',
    kg: 'Κιλά',
    reps: 'Επαν.',
    notes: 'Σημειώσεις',
    /** Without these two columns a treadmill or a plank exports as a blank row — the same
        silent loss the four `SetKind`s exist to prevent. */
    seconds: 'Δευτ.',
    meters: 'Μέτρα',
    rpe: 'RPE',
  },

  /** Copy for the routed stubs. It says what is missing and when it arrives — never fake data. */
  placeholder: {
    badge: 'Δεν έχει χτιστεί ακόμα',
    body: 'Η οθόνη υπάρχει για να δουλεύει η πλοήγηση. Το περιεχόμενό της γράφεται στο {{milestone}}.',
    noData: 'Δεν εμφανίζονται πραγματικά δεδομένα εδώ.',
    routeParams: 'Παράμετροι διαδρομής',
    /** One line per screen on what the finished thing does. Named, not generic. */
    screens: {
      athletes: 'Η λίστα των αθλητών, με αναζήτηση και την τελευταία τους προπόνηση.',
      athlete: 'Η κάρτα ενημέρωσης, τα στατιστικά και το ιστορικό προπονήσεων ενός αθλητή.',
      log: 'Η καταγραφή της προπόνησης: μπλοκ ασκήσεων, σετ, όγκος και χρονόμετρο.',
      calendar: 'Εβδομαδιαία προβολή με τα ραντεβού και τις προσωπικές προπονήσεις.',
      library: 'Ο κατάλογος ασκήσεων, με φίλτρα κατηγορίας και εξοπλισμού.',
      team: 'Οι προπονητές του γυμναστηρίου, οι ρόλοι τους και οι προσκλήσεις.',
      settings: 'Γυμναστήριο, εμφάνιση, γλώσσα, εξαγωγή δεδομένων και λογαριασμός.',
      auth: 'Σύνδεση με κωδικό μιας χρήσης στο email σου.',
      join: 'Είσοδος σε γυμναστήριο μέσω συνδέσμου πρόσκλησης.',
    },
  },

  /**
   * What has and has not been saved.
   *
   * Every string here is read as a promise, so none of them may be generous. "Αποθηκεύτηκε"
   * appears only where a write is genuinely at rest — on the server, or, in demo mode, on the
   * one phone that holds it — and never next to work still sitting in a queue. The prototype's
   * "Auto-saved" toast fired from a button that saved nothing; that is the one lie this app
   * cannot afford, because a coach who believes it stops re-checking.
   */
  sync: {
    label: 'Κατάσταση αποθήκευσης',
    /** No server exists in this mode. The sentence names the phone and stops there. */
    local: 'Αποθηκεύτηκε σε αυτό το κινητό',
    localBody:
      'Μόνο εδώ, σε αυτόν τον browser. Δεν στέλνεται πουθενά, δεν το βλέπει άλλος προπονητής και χάνεται αν καθαριστούν τα δεδομένα του browser.',
    saved: 'Αποθηκεύτηκε στον διακομιστή',
    savedBody: 'Δεν εκκρεμεί καμία αλλαγή.',
    sending: 'Αποστολή…',
    pending_one: '{{count}} αλλαγή σε αναμονή',
    pending_other: '{{count}} αλλαγές σε αναμονή',
    pendingBody: 'Γραμμένες σε αυτό το κινητό, όχι ακόμη στον διακομιστή.',
    offline: 'Εκτός σύνδεσης',
    offlineBody: 'Ό,τι γράφεις μπαίνει στην ουρά και φεύγει μόλις επανέλθει το δίκτυο.',
    failed_one: '{{count}} αλλαγή δεν στάλθηκε',
    failed_other: '{{count}} αλλαγές δεν στάλθηκαν',
    /** An op is applied or it is here, where a human can see it. It is never dropped and never
        retried forever — a queue that does either stops working without saying so. */
    failedBody:
      'Ο διακομιστής τις απέρριψε. Μένουν εδώ μέχρι να τις ξαναστείλεις: τίποτα δεν σβήνεται από μόνο του και τίποτα δεν ξαναδοκιμάζεται στο άπειρο.',
    retry: 'Ξαναστείλε',
    retryAll: 'Ξαναστείλε τες',
    requeued_one: '{{count}} αλλαγή μπήκε ξανά στην ουρά.',
    requeued_other: '{{count}} αλλαγές μπήκαν ξανά στην ουρά.',
    discard: 'Οριστική απόρριψη',
    discarded: 'Η αλλαγή απορρίφθηκε οριστικά.',
    queueTitle: 'Ουρά αποστολής',
    deadTitle: 'Απορρίφθηκαν από τον διακομιστή',
    reason: 'Αιτία',
    lastError: 'Τελευταίο σφάλμα',
  },

  /**
   * Strings the primitives in `src/ui/` own.
   *
   * They live here rather than as component defaults for the usual reason, plus one specific to
   * them: an `aria-label` is a UI string that never appears on screen, so a hardcoded English
   * one is invisible in review and audible only to the trainer using VoiceOver in Greek.
   */
  ui: {
    dismiss: 'Απόρριψη',
    notifications: 'Ειδοποιήσεις',
    rowActions: 'Ενέργειες γραμμής',
    increase: 'Αύξηση',
    decrease: 'Μείωση',
    increaseBy: 'Αύξηση κατά {{amount}}',
    decreaseBy: 'Μείωση κατά {{amount}}',
    keypad: 'Αριθμητικό πληκτρολόγιο',
    digit: 'Ψηφίο {{digit}}',
    /** The Greek decimal separator. The pad emits a comma because that is what is typed here. */
    decimalComma: 'Υποδιαστολή',
    backspace: 'Διαγραφή ψηφίου',
    recentLoads: 'Πρόσφατα',
    commit: 'Καταχώριση',
    invalidNumber: 'Μη έγκυρος αριθμός',
    noValue: 'Χωρίς τιμή',
  },

  errors: {
    notFoundTitle: 'Η σελίδα δεν βρέθηκε',
    notFoundBody: 'Ο σύνδεσμος δεν αντιστοιχεί σε οθόνη της εφαρμογής.',
    genericTitle: 'Κάτι πήγε στραβά',
    genericBody: 'Δοκίμασε ξανά. Αν επιμείνει, κλείσε και ξανάνοιξε την εφαρμογή.',
    backToAthletes: 'Πίσω στους αθλητές',
  },

  /**
   * The A4 sheet. Printing is what the gym falls back to when a phone dies mid-session, so the
   * blank variant is a first-class choice and not a consolation prize: it is the one thing the
   * paper sheet still does better.
   */
  print: {
    action: 'Εκτύπωση',
    chooseTitle: 'Εκτύπωση φύλλου',
    filled: 'Φύλλο αθλητή',
    filledHint: 'Οι τελευταίες προπονήσεις, με προπονητή και ημερομηνία σε κάθε γραμμή.',
    blank: 'Κενό φύλλο',
    blankHint: 'Γραμμογραφημένο, για το πάτωμα όταν πέσει το κινητό.',
    blankTitle: 'Κενό φύλλο προπόνησης',
    setNo: 'Σετ {{index}}',
    printedAt: 'Εκτυπώθηκε {{date}}',
    transcribe: 'Μετάφερε τις γραμμές στο TrainHub μετά την προπόνηση.',
  },

  /**
   * Strings that exist only for assistive tech and the keyboard. Nothing here is decoration:
   * the skip link is the one control a coach on a keyboard needs before any other, because a
   * screen's header — back, search, print — otherwise sits between them and the list.
   */
  /**
   * The μυϊκή ομάδα axis — the finer one the gym owner asked for, sitting BESIDE the coarse
   * `categories` group rather than replacing it. Both appear on the same row in the picker,
   * which is why the two vocabularies have to stay visibly different: a category is where on
   * the body, a muscle group is which muscle.
   *
   * The group NAMES themselves are data, not strings — they live in `muscle_groups.name_el`
   * because a gym adds its own. Nothing here names a muscle.
   */
  muscles: {
    title: 'Μυϊκές ομάδες',
    group: 'Μυϊκή ομάδα',
    filter: 'Φίλτρο μυϊκής ομάδας',
    /** The `muscleGroupId === null` bucket. Never dropped, never silently hidden. */
    unclassified: 'Χωρίς μυϊκή ομάδα',
    unclassifiedHint: 'Ασκήσεις που δεν έχουν μπει ακόμα σε μυϊκή ομάδα.',
    primary: 'Κύρια',
    secondary: 'Δευτερεύουσα',
    roleHint: 'Ένα πάτημα: κύρια. Δεύτερο: δευτερεύουσα. Τρίτο: καμία.',
    file: 'Ταξινόμηση',
    fileTitle: 'Σε ποια μυϊκή ομάδα;',
    /** Says out loud why one exercise may sit under two headings, before it looks like a bug. */
    fileHint:
      'Μια άσκηση μπορεί να ανήκει σε πολλές ομάδες: οι πιέσεις πάγκου είναι στήθος κύρια και τρικέφαλοι δευτερεύουσα.',
    fileDone: 'Η άσκηση ταξινομήθηκε.',
    fileFailed: 'Η ταξινόμηση δεν αποθηκεύτηκε. Δοκίμασε ξανά.',
    sharedLocked: 'Ο κοινός κατάλογος έρχεται ταξινομημένος και δεν αλλάζει από εδώ.',
    /** Shown while the trainer is mid-session, which is the only moment this gets done. */
    createHint: 'Διάλεξέ τη τώρα — μετά την προπόνηση δεν την ταξινομεί κανείς.',
    empty: 'Καμία άσκηση σε αυτή τη μυϊκή ομάδα.',
    loadFailed: 'Οι μυϊκές ομάδες δεν φορτώθηκαν. Οι ασκήσεις φαίνονται αταξινόμητες.',
  },

  /** `/install`: one public page, the same for trainers and athletes. */
  install: {
    title: 'Βάλε την εφαρμογή',
    subtitle: 'Σε κινητό, iPad ή υπολογιστή. Χωρίς App Store και Google Play.',
    button: 'Εγκατάσταση εφαρμογής',
    device: 'Συσκευή',
    ios: 'iPhone / iPad',
    android: 'Android',
    desktop: 'Υπολογιστής',
    steps: 'Βήματα εγκατάστασης',
    iosStep1: 'Στο Safari, πάτα «Κοινοποίηση». Αν δεν φαίνεται, πάτα πρώτα τις τρεις τελείες (⋯).',
    iosStep2: 'Διάλεξε «Προσθήκη στην οθόνη Αφετηρίας» και μετά «Προσθήκη». Ίσως χρειαστεί να κατέβεις πιο κάτω στη λίστα.',
    iosStep3: 'Άνοιξε το PowerHouse από το νέο εικονίδιο.',
    androidStep1: 'Στο Chrome, πάτα το μενού (⋮) πάνω δεξιά.',
    androidStep2: 'Διάλεξε «Εγκατάσταση εφαρμογής» ή «Προσθήκη στην αρχική οθόνη».',
    androidStep3: 'Άνοιξε το PowerHouse από το νέο εικονίδιο.',
    desktopStep1: 'Άνοιξε αυτή τη σελίδα στο Chrome ή στο Edge.',
    desktopStep2: 'Πάτα το εικονίδιο εγκατάστασης στα δεξιά της γραμμής διευθύνσεων. Σε Mac με Safari: Αρχείο → «Προσθήκη στο Dock».',
    desktopStep3: 'Άνοιξε το PowerHouse σαν κανονικό πρόγραμμα.',
    thenTitle: 'Πώς συνδέεσαι',
    athlete: 'Αθλητής:',
    athleteBody: 'άνοιξε πρώτα τον προσωπικό σύνδεσμο που σου έστειλε το γυμναστήριο και φτιάξε λογαριασμό. Μετά συνδέεσαι στην εφαρμογή με τα ίδια στοιχεία.',
    trainer: 'Προπονητής:',
    trainerBody: 'συνδέεσαι με το όνομα χρήστη και τον κωδικό που σου έδωσε το γυμναστήριο.',
    iosSignIn: 'Σε iPhone και iPad προτίμησε λογαριασμό με email και κωδικό: η σύνδεση με Google ή Microsoft δεν λειτουργεί μέσα από το εικονίδιο.',
    installed: 'Η εφαρμογή είναι εγκατεστημένη',
    installedHint: 'Θα τη βρεις με το εικονίδιο PowerHouse. Τα βήματα από κάτω είναι για άλλη συσκευή.',
    inAppIos: 'Άνοιξε τη σελίδα στο Safari',
    inAppAndroid: 'Άνοιξε τη σελίδα στο Chrome',
    inAppHint: 'Τώρα είσαι μέσα σε άλλη εφαρμογή και από εδώ δεν γίνεται εγκατάσταση. Αντίγραψε τον σύνδεσμο και επικόλλησέ τον στον browser.',
    open: 'Συνέχεια χωρίς εγκατάσταση',
    link: 'Σύνδεσμος εγκατάστασης',
    qr: 'QR εγκατάστασης',
    shareHint: 'Ο ίδιος σύνδεσμος για προπονητές και αθλητές. Δείχνει μόνο τα βήματα· για να δει ο αθλητής τα δικά του, χρειάζεται και τον προσωπικό του σύνδεσμο από την καρτέλα του.',
    shareText: 'Βάλε την εφαρμογή του γυμναστηρίου:',
    loginLink: 'Εγκατάσταση στο κινητό ή στον υπολογιστή',
  },

  a11y: {
    skipToContent: 'Μετάβαση στο περιεχόμενο',
    /** The scroll region's name on a screen that passed no title of its own. */
    mainContent: 'Περιεχόμενο οθόνης',
  },
}

/**
 * The resource shape. `en.ts` is annotated with it, and `TranslationKey` in `./index.ts` is
 * derived from it, so both languages and every `t()` call move together.
 */
export type Translation = typeof el
