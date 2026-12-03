export type Locale='en'|'hi';
const messages:Record<Locale,Record<string,string>>={en:{dashboard:'Dashboard',courses:'My Courses',practice:'Practice',tutor:'AI Tutor',studyPlan:'Study Plan',progress:'Progress',certificates:'Certificates',community:'Community',admin:'Admin Dashboard',notifications:'Notifications',loading:'Loading your learning space…'},hi:{dashboard:'डैशबोर्ड',courses:'मेरे पाठ्यक्रम',practice:'अभ्यास',tutor:'AI ट्यूटर',studyPlan:'अध्ययन योजना',progress:'प्रगति',certificates:'प्रमाणपत्र',community:'समुदाय',admin:'व्यवस्थापक डैशबोर्ड',notifications:'सूचनाएँ',loading:'आपका अध्ययन स्थान खुल रहा है…'}};
export function locale():Locale{return localStorage.getItem('vertex_locale')==='hi'?'hi':'en'}
export function setLocale(value:Locale){localStorage.setItem('vertex_locale',value);document.documentElement.lang=value}
export function t(key:string,value=locale()){return messages[value as Locale]?.[key]||messages.en[key]||key}
