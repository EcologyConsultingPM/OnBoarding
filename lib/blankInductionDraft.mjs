// Proposed wording only: the shared onboarding tables contained no checklist
// items when this draft was prepared. Phase and section names mirror that source.
export const DRAFT_INDUCTION_PHASES = [
  { label: "Getting Started", subtitle: "Before your first day", sections: [
    { title: "Employee Details", items: ["Record employee name, role and commencement date.", "Provide workplace contact details.", "Confirm relevant employment documentation has been provided."] },
    { title: "Pre-Commencement Checklist", items: ["Confirm start date, time and location.", "Confirm first-day contact and arrangements.", "Arrange required access and equipment."] },
  ] },
  { label: "Day 1", subtitle: "Your first day with the team", sections: [
    { title: "People & Culture", items: ["Meet the team and key contacts.", "Discuss the role, responsibilities and reporting line.", "Review workplace policies and how to raise questions."] },
    { title: "IT & Systems", items: ["Confirm access to required accounts and systems.", "Review information security and confidentiality requirements.", "Locate shared resources and support contacts."] },
    { title: "WHS", items: ["Review relevant workplace health and safety information.", "Discuss hazards, incident reporting and emergency arrangements.", "Identify applicable training and site induction requirements."] },
    { title: "Equipment & Field Kit Issuance", items: ["Identify equipment and PPE required for the role.", "Record equipment issued and its condition.", "Discuss equipment use, care and reporting faults."] },
    { title: "Vehicle & Driving Authorisation", items: ["Confirm driving duties and authorisation requirements.", "Review vehicle use and inspection arrangements.", "Identify licence or training requirements where applicable."] },
    { title: "Emergency Contact Details — Employee", items: ["Record nominated emergency contact name and relationship.", "Record emergency contact phone number or numbers.", "Confirm how emergency contact information is maintained."] },
  ] },
  { label: "Week 1", subtitle: "Settling in", sections: [
    { title: "Week 1 Tasks", items: ["Review initial work priorities and training needs.", "Meet relevant colleagues and project contacts.", "Locate role-related procedures and resources.", "Schedule an initial check-in with the supervisor."] },
  ] },
  { label: "Contacts & Links", subtitle: "Who to know, where to find things", sections: [
    { title: "Key Contacts", items: ["Record key contact names and roles.", "Record contact details for work support."] },
    { title: "Important Links", items: ["Locate key systems and document libraries.", "Record links to relevant policies and resources."] },
  ] },
  { label: "30/60/90 Reviews", subtitle: "Check-ins as you settle into the role", sections: [
    { title: "30 Day", items: ["Review role progress and questions.", "Record follow-up actions."] },
    { title: "60 Day", items: ["Review role progress and questions.", "Record follow-up actions."] },
    { title: "90 Day", items: ["Review role progress and questions.", "Record follow-up actions."] },
  ] },
];
