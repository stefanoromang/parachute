// Both the reading window and the prototype use the same story and credit.
const helpProjects = ["Skydive", "Opensky", "Freefall", "BUADive"];

function helpBackground(story, credit, locale, translate) {
  const line = (tag, text, values) => {
    const node = document.createElement(tag);
    node.textContent = translate(text, values);
    return node;
  };
  story.replaceChildren(
    line("p", "Why we built Parachute, in 3 steps"),
    line("p", "Spoiler: the budget was easier to read than the menu. 😅"),
    line("h3", "😩 Step 1: The Problem"),
    line("blockquote", "“Which button gets me back to the numbers?”"),
    line(
      "p",
      "With a monthly budget open, we can spot a total that looks wrong before we can find the row behind it. We scroll past groceries, hunt for the search box, then lose the total while checking the numbers. Each time the question changes, we have to find our place again.",
    ),
    line("p", "Small detours. Same spreadsheet."),
    line("h3", "💡 Step 2: The Idea"),
    line("blockquote", "“What if we could just ask where?”"),
    line(
      "p",
      "On the AI Solutions team, we wanted to ask about the sheet without writing out which row, column and menu to open. Sometimes pointing to the search box is enough. If you want the AI to make an edit, you should be able to read its next steps before your hands leave the keyboard.",
    ),
    line("p", "Point first. Decide who clicks."),
    line("h3", "🚀 Step 3: The Solution Delivered"),
    line("blockquote", "“We put that choice in the bar.”"),
    line(
      "p",
      "We built Parachute so you can ask CollectivIQ or a local model about the screen. Guide can mark the button and leave the click to you. Dry run shows a group of steps and waits for Run; Drive can click and type, with Stop still in the bar.",
    ),
    line("p", "Your screen. Your call."),
    line(
      "p",
      "Use the time you save finding a button to decide what the numbers mean.",
    ),
  );
  // British English uses the approved conjunction without a serial comma.
  const projects = new Intl.ListFormat(
    locale === "en" ? "en-GB" : locale,
  ).format(helpProjects);
  credit.replaceChildren(
    line("p", "Inspired by {projects}", { projects }),
    line("p", "Parachute’s code began from {upstream}’s.", {
      upstream: helpProjects[1],
    }),
  );
}
