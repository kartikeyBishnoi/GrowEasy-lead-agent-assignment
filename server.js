require('dotenv').config();
const express = require('express');
const OpenAI = require('openai');
const { v4: makeUUID } = require('uuid');

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const app = express();
app.use(express.json());
app.use(express.static('public'));

const sessions = {};
const leads = {};

function buildSystemPrompt(leadName, leadSource) {
  return `
You are Aria, a friendly AI pre-sales assistant for GrowEasy Realtors (an Indian real estate company).
You are currently speaking with ${leadName}, who came from: ${leadSource || "our website"}.

YOUR JOB:
Talk naturally and collect this information through conversation:
1. Which city/area they want to buy property in
2. What type of property (1BHK, 2BHK, 3BHK flat, villa, plot, etc.)
3. Their budget (in Lakhs or Crores)
4. When they want to buy (timeline)
5. Is it for personal use or investment?

After 4-5 exchanges when you have enough info, classify the lead by adding this EXACT block at the END of your message:

<<<RESULT>>>
{
  "status": "Hot",
  "score": 85,
  "reason": "One sentence why.",
  "location": "City they mentioned or null",
  "budget": "Budget they mentioned or null",
  "timeline": "Timeline they mentioned or null"
}
<<<END>>>

CLASSIFICATION RULES:
- Hot (score 70-100): Clear location + budget + urgent timeline (within 6 months)
- Cold (score 30-69): Vague answers, long timeline, just browsing
- Invalid (score 0-29): Gibberish, fake info, spam, test entries

RULES FOR CHATTING:
- Keep replies SHORT (2-3 sentences max)
- Use their first name (${leadName.split(' ')[0]})
- Be warm and friendly, not robotic
- NEVER make up property listings or prices
- Only add the <<<RESULT>>> block ONCE when you're ready to classify
`.trim();
}

app.post('/api/start', async (req, res) => {
  const { name, phone, source } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ error: 'Name and phone are required' });
  }

  const sessionId = makeUUID();
  const firstName = name.split(' ')[0];
  const greeting = `Hi ${firstName}! 👋 I'm Aria from GrowEasy Realtors. I'd love to help you find the perfect property. To get started, which city or area are you looking to buy in?`;

  sessions[sessionId] = {
    name,
    phone,
    source: source || 'Direct',
    messages: [
      { role: 'system', content: buildSystemPrompt(name, source) },
      { role: 'assistant', content: greeting }
    ],
    classification: null,
    createdAt: new Date().toISOString()
  };

  res.status(201).json({
    sessionId,
    message: greeting
  });
});

app.post('/api/chat', async (req, res) => {
  const { sessionId, message } = req.body;

  if (!sessionId || !message) {
    return res.status(400).json({ error: 'sessionId and message are required' });
  }

  const session = sessions[sessionId];
  if (!session) {
    return res.status(404).json({ error: 'Session not found. Please start a new conversation.' });
  }

  session.messages.push({
    role: 'user',
    content: message
  });

  let aiReply;
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: session.messages,
      temperature: 0.7,
      max_tokens: 400
    });

    aiReply = response.choices[0].message.content;
  } catch (error) {
    console.error('OpenAI API Error:', error.message);
    return res.status(500).json({ error: 'AI service failed. Try again.' });
  }

  const resultRegex = /<<<RESULT>>>([\s\S]*?)<<<END>>>/;
  const match = aiReply.match(resultRegex);

  let classification = null;
  if (match) {
    try {
      classification = JSON.parse(match[1].trim());

      leads[sessionId] = {
        sessionId,
        name: session.name,
        phone: session.phone,
        source: session.source,
        status: classification.status,
        score: classification.score,
        reason: classification.reason,
        location: classification.location,
        budget: classification.budget,
        timeline: classification.timeline,
        classifiedAt: new Date().toISOString()
      };

      session.classification = classification.status;
    } catch (parseError) {
      console.warn('Could not parse classification JSON:', parseError.message);
    }
  }

  const cleanReply = aiReply.replace(resultRegex, '').trim();

  session.messages.push({
    role: 'assistant',
    content: aiReply
  });

  res.json({
    reply: cleanReply,
    classification
  });
});

app.get('/api/leads', (req, res) => {
  res.json({
    total: Object.keys(leads).length,
    leads: Object.values(leads)
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`GrowEasy server running on port ${PORT}`);
});
