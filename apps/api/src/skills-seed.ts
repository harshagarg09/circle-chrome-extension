import type { SkillRecipeInput } from "@circle/shared/skills";

/**
 * The Circle team's starter skills, listed and verified in the gallery from day one.
 * Fixed ids, so POST /admin/skills/seed can run again after edits. Each one has eval
 * cases in evals/cases.ts.
 */
export const SEED_SKILLS: { id: string; recipe: SkillRecipeInput }[] = [
  // ---------- work ----------
  {
    id: "sk_seed000000000001",
    recipe: {
      name: "Job post to tracker row",
      description: "Turns a job post into one row for your job-hunt spreadsheet.",
      instruction:
        "Make a table with exactly one row and these columns: Company, Role, Location, Work mode (remote, hybrid or office), Experience, Salary, Apply by, Key skills. Use only what the post says; leave a cell empty when it doesn't say.",
      output: "table",
      sites: ["linkedin.com", "naukri.com", "indeed.com", "wellfound.com", "instahyre.com"],
      types: [],
    },
  },
  {
    id: "sk_seed000000000002",
    recipe: {
      name: "Ticket to standup update",
      description: "Writes a two-line standup update from a Jira or Linear ticket.",
      instruction:
        "Write a standup update about this ticket in two or three short lines: what it is, where it stands, and what's next or blocking. Use the ticket's own key and title. No greeting.",
      output: "draft",
      sites: ["atlassian.net", "linear.app"],
      types: [],
    },
  },
  {
    id: "sk_seed000000000003",
    recipe: {
      name: "Pull request at a glance",
      description: "What a pull request changes, what to check, and any risks.",
      instruction:
        "Explain this pull request for a reviewer: what it changes and why (2 bullets), what to look at closely (2 bullets), and any risk such as missing tests or a breaking change. Stay with what the page shows.",
      output: "answer",
      sites: ["github.com", "gitlab.com", "bitbucket.org"],
      types: [],
    },
  },
  {
    id: "sk_seed000000000004",
    recipe: {
      name: "Decisions and next steps",
      description: "Boils a long email thread down to what was decided and who does what.",
      instruction:
        "From this thread, list what was decided, then the next steps as 'Person: task (by when)'. If nothing was decided, say so. End with any open question still waiting for an answer.",
      output: "answer",
      sites: [],
      types: ["email", "text"],
    },
  },
  {
    id: "sk_seed000000000005",
    recipe: {
      name: "Meeting prep brief",
      description: "A short brief before a meeting: purpose, people, what to bring.",
      instruction:
        "Write a meeting prep brief: the meeting's purpose in one line, who is involved and their role if stated, the decisions or questions likely to come up, and anything to read or bring. Keep it under 120 words.",
      output: "answer",
      sites: [],
      types: ["email", "event"],
    },
  },
  {
    id: "sk_seed000000000006",
    recipe: {
      name: "Polite follow-up",
      description: "A short, friendly nudge when someone hasn't replied.",
      instruction:
        "Write a short, polite follow-up to this email for when there has been no reply. Refer to the original request in one line, make the ask clear, and offer to help if anything is unclear. Under 80 words, no subject line.",
      output: "draft",
      sites: [],
      types: ["email"],
    },
  },
  {
    id: "sk_seed000000000007",
    recipe: {
      name: "Lead to CRM note",
      description: "A clean CRM note from a lead's profile or email.",
      instruction:
        "Write a CRM note about this person or company: who they are, what they need or asked about, budget or timing if stated, and the next step. Short labelled lines, no greeting.",
      output: "draft",
      sites: ["hubspot.com", "lightning.force.com", "zoho.com", "linkedin.com"],
      types: [],
    },
  },

  // ---------- money and admin ----------
  {
    id: "sk_seed000000000008",
    recipe: {
      name: "Invoice details",
      description: "Pulls the key fields out of an invoice, including GST.",
      instruction:
        "Make a table with one row and these columns: Seller, Invoice number, Invoice date, Due date, GSTIN, Taxable value, CGST, SGST, IGST, Total. Copy amounts exactly as written; leave a cell empty when it isn't there.",
      output: "table",
      sites: [],
      types: ["text", "table", "form", "email"],
    },
  },
  {
    id: "sk_seed000000000009",
    recipe: {
      name: "Payment reminder",
      description: "A firm but friendly reminder for an unpaid invoice.",
      instruction:
        "Write a payment reminder for this invoice: name the invoice number, amount and due date if shown, say it is now due, and ask when payment will be made. Friendly and firm, under 90 words.",
      output: "draft",
      sites: [],
      types: ["email", "text", "table"],
    },
  },
  {
    id: "sk_seed000000000010",
    recipe: {
      name: "Is this safe?",
      description: "Checks an email, message or offer for signs of a scam.",
      instruction:
        "Judge whether this looks like a scam or phishing. Start with one of: 'Looks safe', 'Be careful' or 'Likely a scam'. Then give up to three reasons you can see on the page, such as urgency, a mismatched sender, a request for codes or payment, or a too-good offer. End with one safe next step, such as checking with the company through its official app. Never tell the person to click a link in the message.",
      output: "answer",
      sites: [],
      types: [],
    },
  },
  {
    id: "sk_seed000000000011",
    recipe: {
      name: "How do I cancel this?",
      description: "Finds the renewal and cancellation terms in plain words.",
      instruction:
        "From this page, say how and when this subscription or plan renews, what it costs on renewal, and how to cancel (where, by when, any fee). If the page doesn't say how to cancel, say so plainly.",
      output: "answer",
      sites: [],
      types: [],
    },
  },
  {
    id: "sk_seed000000000012",
    recipe: {
      name: "Risky clauses",
      description: "Flags clauses in an agreement worth a second look.",
      instruction:
        "List up to five clauses in this agreement that deserve a second look before signing, such as lock-in periods, penalties, automatic renewal, deposits, liability or notice periods. For each: what it says in plain words and why it matters. Add that this is not legal advice.",
      output: "answer",
      sites: [],
      types: ["text", "form"],
    },
  },
  {
    id: "sk_seed000000000013",
    recipe: {
      name: "Spending by category",
      description: "Groups a statement's transactions into categories with totals.",
      instruction:
        "Make a table of spending by category from these transactions, with columns Category, Number of transactions, Total. Use categories such as Food, Travel, Shopping, Bills, Subscriptions, Transfers and Other. Copy amounts as written and add them carefully.",
      output: "table",
      sites: [],
      types: ["table", "text"],
    },
  },
  {
    id: "sk_seed000000000014",
    recipe: {
      name: "Documents I need",
      description: "A checklist of documents and details a form or application asks for.",
      instruction:
        "Make a checklist of every document, detail and fee this form or application asks for, as short bullets, then any deadline. Only include what the page asks for.",
      output: "answer",
      sites: [],
      types: ["form", "text"],
    },
  },

  // ---------- travel ----------
  {
    id: "sk_seed000000000015",
    recipe: {
      name: "Trip to calendar",
      description: "Turns a flight, train or bus booking into a calendar event.",
      instruction:
        "Make one calendar event for this journey. Title: the route and carrier with the flight or train number, for example 'Delhi to Goa, IndiGo 6E 123'. Start at departure and end at arrival in local time. Put the booking reference, PNR, seat and terminal or platform in the notes when shown.",
      output: "event",
      sites: [],
      types: ["email", "text", "event"],
    },
  },

  // ---------- shopping ----------
  {
    id: "sk_seed000000000016",
    recipe: {
      name: "What reviewers really say",
      description: "The real pattern behind a product's reviews.",
      instruction:
        "Summarize what these reviews say: the top three praises and top three complaints, with how common each seems. Point out signs of fake or paid reviews if you see them. End with who this product suits and who should skip it.",
      output: "answer",
      sites: ["amazon.in", "amazon.com", "flipkart.com", "myntra.com", "nykaa.com"],
      types: [],
    },
  },
  {
    id: "sk_seed000000000017",
    recipe: {
      name: "Before you buy",
      description: "What to check on a product page before paying.",
      instruction:
        "From this product page, list what to check before buying: the exact model or variant, warranty, return window, delivery date, seller, and any hidden charges. Then two questions worth asking the seller. Only use what the page shows.",
      output: "answer",
      sites: ["amazon.in", "amazon.com", "flipkart.com", "croma.com", "reliancedigital.in"],
      types: [],
    },
  },

  // ---------- home ----------
  {
    id: "sk_seed000000000018",
    recipe: {
      name: "Recipe to shopping list",
      description: "A shopping list from a recipe, scaled to your servings.",
      instruction: "Turn this recipe into a shopping list grouped by aisle (vegetables, dairy, spices, staples), scaled to the number of servings the person gives.",
      output: "answer",
      sites: [],
      types: ["text"],
      input: { label: "How many servings?" },
    },
  },
  {
    id: "sk_seed000000000019",
    recipe: {
      name: "Circular to calendar",
      description: "Puts the main date from a school or office circular into your calendar.",
      instruction:
        "Make one calendar event for the most important date in this circular, such as an exam, holiday, meeting or fee deadline. Put what to bring or do in the notes.",
      output: "event",
      sites: [],
      types: ["text", "email", "event"],
    },
  },
  {
    id: "sk_seed000000000020",
    recipe: {
      name: "Explain in simple Hindi",
      description: "Explains the selection in simple, everyday Hindi.",
      instruction: "Explain this in simple, everyday Hindi in Devanagari script, as you would to a family member. Keep technical words in English where people normally do.",
      output: "answer",
      sites: [],
      types: [],
    },
  },

  // ---------- study and research ----------
  {
    id: "sk_seed000000000021",
    recipe: {
      name: "Make flashcards",
      description: "Five question-and-answer flashcards from what you circled.",
      instruction: "Make five flashcards that test the most important ideas here, as a table with columns Question and Answer. Keep each answer under 20 words.",
      output: "table",
      sites: [],
      types: ["text", "chart", "table"],
    },
  },
  {
    id: "sk_seed000000000022",
    recipe: {
      name: "Paper in plain words",
      description: "A research paper's question, method and finding, plainly.",
      instruction:
        "Explain this research in plain words: the question, how they studied it, what they found (with the key number), and one limitation. Four short labelled lines.",
      output: "answer",
      sites: ["arxiv.org", "nature.com", "sciencedirect.com", "pubmed.ncbi.nlm.nih.gov", "researchgate.net"],
      types: [],
    },
  },
  {
    id: "sk_seed000000000023",
    recipe: {
      name: "Turn into a checklist",
      description: "Any set of instructions as a step-by-step checklist.",
      instruction: "Turn these instructions into a numbered checklist of short steps in order, one action per step. Keep any warning or requirement next to the step it belongs to.",
      output: "answer",
      sites: [],
      types: ["text", "form"],
    },
  },
  {
    id: "sk_seed000000000024",
    recipe: {
      name: "Reply in a different tone",
      description: "Rewrites your draft in the tone you choose.",
      instruction: "Rewrite this text in the tone the person asks for, keeping every fact, number and request. Same length or shorter.",
      output: "draft",
      sites: [],
      types: ["text", "email"],
      input: { label: "Which tone? (warmer, firmer, shorter, more formal)" },
    },
  },
];
