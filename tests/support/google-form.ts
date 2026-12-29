/** A response as the script on the real form sends it, with the form's own question ids and wording. Everyone in it is invented. */
export function formResponse(responseId: string, person: { name?: string; email?: string; phone?: string; support?: string[]; sparked?: string[]; more?: string } = {}) {
  const answer = (itemId: string, question: string, value: string | string[]) => ({ itemId, question, answer: value });
  return {
    type: "response", responseId, submittedAt: "2026-12-29T07:30:00.000Z",
    answers: [
      answer("225759760", "What's your name?", person.name ?? "Achieng Sample"),
      answer("2055370655", "What's the best email address to reach you?", person.email ?? "Achieng@Example.test"),
      answer("1188310840", "What's the best phone number to reach you?", person.phone ?? "0712 345 678"),
      answer("1420223374", "Which of these best describes you?", "Business owner / entrepreneur"),
      answer("337577330", "Tell me a little about what you do.", ""),
      answer("1169014891", "What sparked your interest in AI? What would you like to explore?", person.sparked ?? ["I want to automate repetitive tasks and workflows."]),
      answer("42021446", "If AI could make one thing easier or better in your life, work or business right now, what would it be?", person.more ?? "Bookings 🌍"),
      answer("274325814", "What kind of support are you most interested in?", person.support ?? [
        "AI Training: I want to learn how to use AI and build assistants, agents or automations myself.",
        "Solution Development: I have a specific problem and want help designing and building an AI solution.",
      ]),
      answer("939034313", "Would you be open to a short, 30-minute discovery call with our team?", "Yes, I'd be happy to have a call."),
      answer("615070954", "Choose a date for your 30-minute discovery call (Kenya time).", "2027-01-05"),
      answer("937633004", "What time works best for you? (Kenya time)", "10:00 AM"),
    ],
  };
}
