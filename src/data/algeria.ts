export interface WilayaInfo {
  code: string;
  nameAr: string;
  nameFr: string;
  communes: { ar: string; fr: string }[];
}

export const ALGERIA_WILAYAS: WilayaInfo[] = [
  { code: '01', nameAr: 'أدرار', nameFr: 'Adrar', communes: [{ ar: 'أدرار', fr: 'Adrar' }, { ar: 'رقان', fr: 'Reggane' }, { ar: 'أولف', fr: 'Aoulef' }] },
  { code: '02', nameAr: 'الشلف', nameFr: 'Chlef', communes: [{ ar: 'الشلف', fr: 'Chlef' }, { ar: 'تنس', fr: 'Ténès' }, { ar: 'وادي الفضة', fr: 'Oued Fodda' }] },
  { code: '03', nameAr: 'الأغواط', nameFr: 'Laghouat', communes: [{ ar: 'الأغواط', fr: 'Laghouat' }, { ar: 'أفلو', fr: 'Aflou' }, { ar: 'قصر الحيران', fr: 'Ksar El Hirane' }] },
  { code: '04', nameAr: 'أم البواقي', nameFr: 'Oum El Bouaghi', communes: [{ ar: 'أم البواقي', fr: 'Oum El Bouaghi' }, { ar: 'عين البيضاء', fr: 'Aïn Beïda' }, { ar: 'عين مليلة', fr: 'Aïn M\'lila' }] },
  { code: '05', nameAr: 'باتنة', nameFr: 'Batna', communes: [{ ar: 'باتنة', fr: 'Batna' }, { ar: 'بريكة', fr: 'Barika' }, { ar: 'عين التوتة', fr: 'Aïn Touta' }] },
  { code: '06', nameAr: 'بجاية', nameFr: 'Béjaïa', communes: [{ ar: 'بجاية', fr: 'Béjaïa' }, { ar: 'أقبو', fr: 'Akbou' }, { ar: 'خراطة', fr: 'Kherrata' }] },
  { code: '07', nameAr: 'بسكرة', nameFr: 'Biskra', communes: [{ ar: 'بسكرة', fr: 'Biskra' }, { ar: 'طولقة', fr: 'Tolga' }, { ar: 'سيدي عقبة', fr: 'Sidi Okba' }] },
  { code: '08', nameAr: 'بشار', nameFr: 'Béchar', communes: [{ ar: 'بشار', fr: 'Béchar' }, { ar: 'القنادسة', fr: 'Kenadsa' }, { ar: 'العبادلة', fr: 'Abadla' }] },
  { code: '09', nameAr: 'البليدة', nameFr: 'Blida', communes: [{ ar: 'البليدة', fr: 'Blida' }, { ar: 'بوفاريك', fr: 'Boufarik' }, { ar: 'الأربعاء', fr: 'Larbaa' }] },
  { code: '10', nameAr: 'البويرة', nameFr: 'Bouira', communes: [{ ar: 'البويرة', fr: 'Bouira' }, { ar: 'الأخضرية', fr: 'Lakhdaria' }, { ar: 'سور الغزلان', fr: 'Sour El Ghozlane' }] },
  { code: '11', nameAr: 'تمنراست', nameFr: 'Tamanrasset', communes: [{ ar: 'تمنراست', fr: 'Tamanrasset' }, { ar: 'أبلسة', fr: 'Abalessa' }] },
  { code: '12', nameAr: 'تبسة', nameFr: 'Tébessa', communes: [{ ar: 'تبسة', fr: 'Tébessa' }, { ar: 'بئر العاتر', fr: 'Bir El Ater' }, { ar: 'الشريعة', fr: 'Cheria' }] },
  { code: '13', nameAr: 'تلمسان', nameFr: 'Tlemcen', communes: [{ ar: 'تلمسان', fr: 'Tlemcen' }, { ar: 'مغنية', fr: 'Maghnia' }, { ar: 'الغزوات', fr: 'Ghazaouet' }] },
  { code: '14', nameAr: 'تيارت', nameFr: 'Tiaret', communes: [{ ar: 'تيارت', fr: 'Tiaret' }, { ar: 'فرندة', fr: 'Frenda' }, { ar: 'السوقر', fr: 'Sougueur' }] },
  { code: '15', nameAr: 'تيزي وزو', nameFr: 'Tizi Ouzou', communes: [{ ar: 'تيزي وزو', fr: 'Tizi Ouzou' }, { ar: 'عزازقة', fr: 'Azazga' }, { ar: 'ذراع بن خدة', fr: 'Draâ Ben Khedda' }] },
  { code: '16', nameAr: 'الجزائر العاصمة', nameFr: 'Alger', communes: [{ ar: 'الجزائر الوسطى', fr: 'Alger-Centre' }, { ar: 'باب الزوار', fr: 'Bab Ezzouar' }, { ar: 'حيدرة', fr: 'Hydra' }, { ar: 'بئر مراد رايس', fr: 'Bir Mourad Raïs' }, { ar: 'الشراقة', fr: 'Chéraga' }, { ar: 'الدرارية', fr: 'Draria' }, { ar: 'الرويبة', fr: 'Rouïba' }] },
  { code: '17', nameAr: 'الجلفة', nameFr: 'Djelfa', communes: [{ ar: 'الجلفة', fr: 'Djelfa' }, { ar: 'عين وسارة', fr: 'Aïn Oussara' }, { ar: 'مسعد', fr: 'Messaad' }] },
  { code: '18', nameAr: 'جيجل', nameFr: 'Jijel', communes: [{ ar: 'جيجل', fr: 'Jijel' }, { ar: 'الطاهير', fr: 'Taher' }, { ar: 'الميلية', fr: 'El Milia' }] },
  { code: '19', nameAr: 'سطيف', nameFr: 'Sétif', communes: [{ ar: 'سطيف', fr: 'Sétif' }, { ar: 'العلمة', fr: 'El Eulma' }, { ar: 'عين ولمان', fr: 'Aïn Oulmene' }] },
  { code: '20', nameAr: 'سعيدة', nameFr: 'Saïda', communes: [{ ar: 'سعيدة', fr: 'Saïda' }, { ar: 'عين الحجر', fr: 'Aïn El Hadjar' }] },
  { code: '21', nameAr: 'سكيكدة', nameFr: 'Skikda', communes: [{ ar: 'سكيكدة', fr: 'Skikda' }, { ar: 'عزابة', fr: 'Azzaba' }, { ar: 'القل', fr: 'Collo' }] },
  { code: '22', nameAr: 'سيدي بلعباس', nameFr: 'Sidi Bel Abbès', communes: [{ ar: 'سيدي بلعباس', fr: 'Sidi Bel Abbès' }, { ar: 'تلاغ', fr: 'Telagh' }] },
  { code: '23', nameAr: 'عنابة', nameFr: 'Annaba', communes: [{ ar: 'عنابة', fr: 'Annaba' }, { ar: 'البوني', fr: 'El Bouni' }, { ar: 'الحجار', fr: 'El Hadjar' }] },
  { code: '24', nameAr: 'قالمة', nameFr: 'Guelma', communes: [{ ar: 'قالمة', fr: 'Guelma' }, { ar: 'وادي الزناتي', fr: 'Oued Zenati' }] },
  { code: '25', nameAr: 'قسنطينة', nameFr: 'Constantine', communes: [{ ar: 'قسنطينة', fr: 'Constantine' }, { ar: 'الخروب', fr: 'El Khroub' }, { ar: 'علي منجلي', fr: 'Ali Mendjeli' }] },
  { code: '26', nameAr: 'المدية', nameFr: 'Médéa', communes: [{ ar: 'المدية', fr: 'Médéa' }, { ar: 'البرواقية', fr: 'Berrouaghia' }] },
  { code: '27', nameAr: 'مستغانم', nameFr: 'Mostaganem', communes: [{ ar: 'مستغانم', fr: 'Mostaganem' }, { ar: 'عين تادلس', fr: 'Aïn Tedles' }] },
  { code: '28', nameAr: 'المسيلة', nameFr: 'M\'Sila', communes: [{ ar: 'المسيلة', fr: 'M\'Sila' }, { ar: 'بوسعادة', fr: 'Bou Saâda' }] },
  { code: '29', nameAr: 'معسكر', nameFr: 'Mascara', communes: [{ ar: 'معسكر', fr: 'Mascara' }, { ar: 'سيق', fr: 'Sig' }, { ar: 'المحمدية', fr: 'Mohammadia' }] },
  { code: '30', nameAr: 'ورقلة', nameFr: 'Ouargla', communes: [{ ar: 'ورقلة', fr: 'Ouargla' }, { ar: 'حاسي مسعود', fr: 'Hassi Messaoud' }] },
  { code: '31', nameAr: 'وهران', nameFr: 'Oran', communes: [{ ar: 'وهران', fr: 'Oran' }, { ar: 'السانية', fr: 'Es Sénia' }, { ar: 'بئر الجير', fr: 'Bir El Djir' }, { ar: 'أرزيو', fr: 'Arzew' }] },
  { code: '32', nameAr: 'البيض', nameFr: 'El Bayadh', communes: [{ ar: 'البيض', fr: 'El Bayadh' }, { ar: 'الأبيض سيدي الشيخ', fr: 'Labiodh Sidi Cheikh' }] },
  { code: '33', nameAr: 'إليزي', nameFr: 'Illizi', communes: [{ ar: 'إليزي', fr: 'Illizi' }, { ar: 'إن أمناس', fr: 'In Amenas' }] },
  { code: '34', nameAr: 'برج بوعريريج', nameFr: 'Bordj Bou Arréridj', communes: [{ ar: 'برج بوعريريج', fr: 'Bordj Bou Arréridj' }, { ar: 'رأس الوادي', fr: 'Ras El Oued' }] },
  { code: '35', nameAr: 'بومرداس', nameFr: 'Boumerdès', communes: [{ ar: 'بومرداس', fr: 'Boumerdès' }, { ar: 'بودواو', fr: 'Boudouaou' }, { ar: 'برج منايل', fr: 'Bordj Menaïel' }] },
  { code: '36', nameAr: 'الطارف', nameFr: 'El Tarf', communes: [{ ar: 'الطارف', fr: 'El Tarf' }, { ar: 'القالة', fr: 'El Kala' }] },
  { code: '37', nameAr: 'تندوف', nameFr: 'Tindouf', communes: [{ ar: 'تندوف', fr: 'Tindouf' }] },
  { code: '38', nameAr: 'تيسمسيلت', nameFr: 'Tissemsilt', communes: [{ ar: 'تيسمسيلت', fr: 'Tissemsilt' }, { ar: 'ثنية الحد', fr: 'Theniet El Had' }] },
  { code: '39', nameAr: 'الوادي', nameFr: 'El Oued', communes: [{ ar: 'الوادي', fr: 'El Oued' }, { ar: 'قمار', fr: 'Guemar' }] },
  { code: '40', nameAr: 'خنشلة', nameFr: 'Khenchela', communes: [{ ar: 'خنشلة', fr: 'Khenchela' }, { ar: 'قايس', fr: 'Kaïs' }] },
  { code: '41', nameAr: 'سوق أهراس', nameFr: 'Souk Ahras', communes: [{ ar: 'سوق أهراس', fr: 'Souk Ahras' }, { ar: 'سدراتة', fr: 'Sedrata' }] },
  { code: '42', nameAr: 'تيبازة', nameFr: 'Tipaza', communes: [{ ar: 'تيبازة', fr: 'Tipaza' }, { ar: 'القليعة', fr: 'Koléa' }, { ar: 'شرشال', fr: 'Cherchell' }] },
  { code: '43', nameAr: 'ميلة', nameFr: 'Mila', communes: [{ ar: 'ميلة', fr: 'Mila' }, { ar: 'شغلوم العيد', fr: 'Chelghoum Laïd' }] },
  { code: '44', nameAr: 'عين الدفلى', nameFr: 'Aïn Defla', communes: [{ ar: 'عين الدفلى', fr: 'Aïn Defla' }, { ar: 'خميس مليانة', fr: 'Khemis Miliana' }] },
  { code: '45', nameAr: 'النعامة', nameFr: 'Naâma', communes: [{ ar: 'النعامة', fr: 'Naâma' }, { ar: 'المشرية', fr: 'Mécheria' }] },
  { code: '46', nameAr: 'عين تموشنت', nameFr: 'Aïn Témouchent', communes: [{ ar: 'عين تموشنت', fr: 'Aïn Témouchent' }, { ar: 'بني صاف', fr: 'Beni Saf' }] },
  { code: '47', nameAr: 'غرداية', nameFr: 'Ghardaïa', communes: [{ ar: 'غرداية', fr: 'Ghardaïa' }, { ar: 'متليلي', fr: 'Metlili' }] },
  { code: '48', nameAr: 'غليزان', nameFr: 'Relizane', communes: [{ ar: 'غليزان', fr: 'Relizane' }, { ar: 'وادي ارهيو', fr: 'Oued Rhiou' }] },
  { code: '49', nameAr: 'تيميمون', nameFr: 'Timimoun', communes: [{ ar: 'تيميمون', fr: 'Timimoun' }] },
  { code: '50', nameAr: 'برج باجي مختار', nameFr: 'Bordj Badji Mokhtar', communes: [{ ar: 'برج باجي مختار', fr: 'Bordj Badji Mokhtar' }] },
  { code: '51', nameAr: 'أولاد جلال', nameFr: 'Ouled Djellal', communes: [{ ar: 'أولاد جلال', fr: 'Ouled Djellal' }] },
  { code: '52', nameAr: 'بني عباس', nameFr: 'Béni Abbès', communes: [{ ar: 'بني عباس', fr: 'Béni Abbès' }] },
  { code: '53', nameAr: 'عين صالح', nameFr: 'In Salah', communes: [{ ar: 'عين صالح', fr: 'In Salah' }] },
  { code: '54', nameAr: 'عين قزام', nameFr: 'In Guezzam', communes: [{ ar: 'عين قزام', fr: 'In Guezzam' }] },
  { code: '55', nameAr: 'تقرت', nameFr: 'Touggourt', communes: [{ ar: 'تقرت', fr: 'Touggourt' }] },
  { code: '56', nameAr: 'جانت', nameFr: 'Djanet', communes: [{ ar: 'جانت', fr: 'Djanet' }] },
  { code: '57', nameAr: 'المغير', nameFr: 'El M\'Ghair', communes: [{ ar: 'المغير', fr: 'El M\'Ghair' }] },
  { code: '58', nameAr: 'المنيعة', nameFr: 'El Meniaa', communes: [{ ar: 'المنيعة', fr: 'El Meniaa' }] },
];

export const JOB_PROFESSION_CATEGORIES = [
  { id: 'tech_it', ar: 'تكنولوجيا المعلومات والبرمجة', fr: 'Informatique & Tech' },
  { id: 'engineering', ar: 'الهندسة والطاقة والبناء', fr: 'Ingénierie, Énergie & BTP' },
  { id: 'finance', ar: 'المحاسبة والمالية والتسيير', fr: 'Finance & Comptabilité' },
  { id: 'commerce', ar: 'التجارة والمبيعات والتوزيع', fr: 'Commerce & Ventes' },
  { id: 'healthcare', ar: 'الصحة والصيدلة', fr: 'Santé & Pharmacie' },
  { id: 'education', ar: 'التعليم والتكوين', fr: 'Éducation & Formation' },
  { id: 'logistics', ar: 'النقل واللوجستيك', fr: 'Transport & Logistique' },
  { id: 'industry', ar: 'الصناعة والإنتاج والصيانة', fr: 'Industrie & Maintenance' },
  { id: 'marketing', ar: 'التسويق والاتصال', fr: 'Marketing & Communication' },
  { id: 'admin', ar: 'الإدارة والموارد البشرية', fr: 'Administration & RH' },
] as const;

export const SERVICE_CATEGORIES = [
  { id: 'electrical', ar: 'أعمال الكهرباء', fr: 'Électricité' },
  { id: 'plumbing', ar: 'السباكة والترصيص', fr: 'Plomberie' },
  { id: 'carpentry', ar: 'النجارة', fr: 'Menuiserie' },
  { id: 'construction', ar: 'البناء والأشغال', fr: 'Construction & BTP' },
  { id: 'cleaning', ar: 'التنظيف', fr: 'Nettoyage' },
  { id: 'transportation', ar: 'النقل والتوصيل', fr: 'Transport' },
  { id: 'photography', ar: 'التصوير الفوتوغرافي', fr: 'Photographie' },
  { id: 'graphic_design', ar: 'التصميم الجرافيكي', fr: 'Design graphique' },
  { id: 'video_editing', ar: 'مونتاج الفيديو', fr: 'Montage vidéo' },
  { id: 'programming', ar: 'البرمجة والتطوير', fr: 'Programmation' },
  { id: 'marketing', ar: 'التسويق الرقمي', fr: 'Marketing digital' },
  { id: 'education', ar: 'التعليم والدروس الخصوصية', fr: 'Éducation & Soutien' },
  { id: 'maintenance', ar: 'الصيانة والتصليح', fr: 'Maintenance & Réparation' },
  { id: 'other', ar: 'خدمات أخرى', fr: 'Autres services' },
] as const;

export function getWilayaLabel(code: string, lang: 'ar' | 'fr'): string {
  const w = ALGERIA_WILAYAS.find((item) => item.code === code);
  if (!w) return code;
  return `${w.code} — ${lang === 'ar' ? w.nameAr : w.nameFr}`;
}

export function formatDzd(amount: number | undefined | null, lang: 'ar' | 'fr'): string {
  if (typeof amount !== 'number' || Number.isNaN(amount)) {
    return lang === 'ar' ? 'حسب الاتفاق' : 'À négocier';
  }
  const formatted = new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    maximumFractionDigits: 0,
  }).format(amount);
  return `${formatted} ${lang === 'ar' ? 'دج' : 'DZD'}`;
}

export function formatLocalDate(isoOrDate: Date | string | undefined | null, lang: 'ar' | 'fr'): string {
  if (!isoOrDate) return '—';
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}
