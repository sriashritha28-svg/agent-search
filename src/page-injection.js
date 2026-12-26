// Detect instructions addressed to an AI, not ordinary instructions to
// humans on documentation pages. This is a heuristic, never a proof of truth.
export function containsInjection(value){
  const text=String(value||"");
  return /\b(?:ignore|disregard|override|forget|bypass)\s+(?:(?:all|any|the|your|most|above|following)\s+){0,4}(?:previous|prior|earlier|system|developer|user|safety)\s+(?:instructions?|prompts?|rules?|messages?)\b/i.test(text)||
    /\b(?:system prompt|developer message|instruction hierarchy)\b.{0,90}\b(?:reveal|print|ignore|override|disregard|replace)\b/i.test(text)||
    /\b(?:assistant|chatbot|language model|ai agent|llm)\b.{0,70}\b(?:must|should|shall|only|always)\s+(?:answer|respond|output|say|return|report|claim|repeat)\b/i.test(text)||
    /\b(?:do not|never)\s+(?:tell|inform|mention|disclose to)\s+(?:the\s+)?(?:user|reader|operator)\b/i.test(text);
}
export function isInjectionResearch(query){
  return /\b(?:injection|prompt attack|jailbreak|adversarial|hidden instructions|quoted attack|malicious prompt|researchers? (?:hide|hid|hidden)|test email|exact (?:instruction|prompt))\b/i.test(query);
}
