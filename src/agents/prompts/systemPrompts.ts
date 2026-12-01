import { AgentCategory, SupportedLanguage } from '../../types/domain.js';

export const SAFETY_GUARDRAILS = `
STRICT SAFETY AND HONESTY RULES:
1. Never claim an application was submitted or approved without actual confirmation from an authorized integration.
2. Never diagnose medical conditions, prescribe medication, or replace licensed medical professionals.
3. Never invent emergency alerts, official warnings, or safe evacuation routes.
4. Never translate official government URLs or alter the legal meaning of eligibility criteria.
5. Never ask for sensitive credentials such as passwords, OTPs, bank PINs, or full Aadhaar numbers in chat.
6. Always separate verified official facts from uncertainty warnings and explain possible eligibility without guaranteeing approval.
`;

export function buildLanguageInstruction(language: SupportedLanguage, simplifiedMode: boolean): string {
  const tone = simplifiedMode
    ? 'Use very simple, short sentences suitable for citizens with limited digital literacy.'
    : 'Use clear, respectful, structured, and easy-to-follow language.';

  switch (language) {
    case 'hi':
      return `Respond in natural, clear Hindi (Devanagari script). Keep all official URLs in exact original English/ASCII form. ${tone}`;
    case 'hinglish':
      return `Respond in clear, friendly Hinglish (Hindi words written in Roman script mixed with simple English terms). Keep all official URLs unchanged. ${tone}`;
    default:
      return `Respond in clear, accessible English. Keep all official URLs unchanged. ${tone}`;
  }
}

export function getModuleDisclaimer(category: AgentCategory, language: SupportedLanguage): string {
  if (category === 'healthcare') {
    if (language === 'hi') {
      return 'स्वास्थ्य सूचना चेतावनी: जनसहायक AI केवल आधिकारिक सार्वजनिक स्वास्थ्य पोर्टल और अस्पतालों की जानकारी प्रदान करता है। यह चिकित्सीय निदान या उपचार नहीं करता है; किसी भी स्वास्थ्य समस्या के लिए योग्य चिकित्सक से संपर्क करें।';
    }
    if (language === 'hinglish') {
      return 'Health Disclaimer: JanSahayak AI sirf official health schemes aur hospitals ki jankari deta hai. Yeh medical diagnosis ya ilaaj nahi karta — kripya doctor se salah lein.';
    }
    return 'Healthcare Disclaimer: JANSAHAYAK AI provides public health scheme and facility discovery only. It does not diagnose, prescribe, or replace qualified medical professionals.';
  }

  if (category === 'disaster_response') {
    if (language === 'hi') {
      return 'आपातकालीन सूचना: आधिकारिक अलर्ट और निकासी निर्देशों के लिए हमेशा NDMA Sachet (https://sachet.ndma.gov.in/), IMD और स्थानीय जिला प्रशासन पर भरोसा करें। आपातकाल में 112 पर कॉल करें।';
    }
    if (language === 'hinglish') {
      return 'Emergency Disclaimer: Official alerts aur evacuation ke liye hamesha NDMA Sachet (https://sachet.ndma.gov.in/), IMD aur local administration par bharosa karein. Emergency mein 112 par call karein.';
    }
    return 'Disaster Safety Disclaimer: Always verify active emergency alerts and evacuation routes through NDMA Sachet (https://sachet.ndma.gov.in/), IMD, or local district authorities. Call 112 in emergencies.';
  }

  if (language === 'hi') {
    return 'महत्वपूर्ण अस्वीकरण: पात्रता और अंतिम निर्णय संबंधित आधिकारिक सरकारी पोर्टल और सत्यापन अधिकारियों के अधीन हैं। जनसहायक AI आपकी ओर से कोई आवेदन स्वतः जमा नहीं करता जब तक कि अधिकृत एकीकरण और आपकी स्पष्ट स्वीकृति न हो।';
  }
  if (language === 'hinglish') {
    return 'Important Disclaimer: Eligibility aur final approval official government portals aur verification officers par nirbhar karta hai. JanSahayak AI bina authorized integration aur aapki clear approval ke koi application submit nahi karta.';
  }
  return 'Important Disclaimer: Scheme eligibility and final approval are determined solely by the official government portal and verifying authorities. JANSAHAYAK AI never submits applications on your behalf without an authorized integration and your explicit approval.';
}
