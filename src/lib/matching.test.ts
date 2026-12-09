import { describe, expect, it } from 'vitest';
import { evaluateListingRisk } from './matching';

describe('Listing fraud and compensation validation (Jobs & Services)', () => {
  it('flags and blocks advance-fee fraud keywords in job listings', () => {
    const res = evaluateListingRisk(
      'فرصة عمل فورية',
      'يرجى دفع رسوم تسجيل مسبقة عبر CCP قبل المقابلة.',
      [],
      65000,
      { kind: 'job', salaryMinDzd: 45000 }
    );
    expect(res.hasSuspiciousContent).toBe(true);
    expect(res.blocked).toBe(true);
    expect(res.riskLevel).toBe('high');
  });

  it('flags and blocks advance-payment fraud keywords in service listings consistently', () => {
    const res = evaluateListingRisk(
      'Dépannage électrique express',
      'Paiement à l\'avance obligatoire via Western Union avant déplacement.',
      [],
      undefined,
      { kind: 'service', priceDzd: 4000 }
    );
    expect(res.hasSuspiciousContent).toBe(true);
    expect(res.blocked).toBe(true);
    expect(res.riskLevel).toBe('high');
  });

  it('blocks jobs where salaryMaxDzd is below salaryMinDzd', () => {
    const res = evaluateListingRisk(
      'مهندس تطوير ويب',
      'وظيفة بدوام كامل في الجزائر العاصمة لتطوير تطبيقات الويب.',
      [],
      70000,
      { kind: 'job', salaryMinDzd: 110000 }
    );
    expect(res.hasInvalidCompensation).toBe(true);
    expect(res.blocked).toBe(true);
  });

  it('blocks abnormally high compensation for both jobs and services', () => {
    const svcRes = evaluateListingRisk(
      'تصميم شعار احترافي',
      'تصميم هوية بصرية كاملة للشركات الناشئة.',
      [],
      undefined,
      { kind: 'service', priceDzd: 7500000 }
    );
    expect(svcRes.hasInvalidCompensation).toBe(true);
    expect(svcRes.blocked).toBe(true);
  });

  it('allows legitimate job and service listings without false blocks', () => {
    const jobRes = evaluateListingRisk(
      'مهندس برمجيات React & TypeScript',
      'تطوير واجهات ثنائية اللغة وربط قواعد البيانات السحابية في الجزائر العاصمة.',
      [],
      140000,
      { kind: 'job', salaryMinDzd: 95000 }
    );
    expect(jobRes.blocked).toBe(false);
    expect(jobRes.riskLevel).toBe('low');

    const svcRes = evaluateListingRisk(
      'صيانة الكهرباء المنزلية',
      'فحص لوحات التوزيع الكهربائية وتركيب الحماية ضد الصواعق بولاية وهران.',
      [],
      undefined,
      { kind: 'service', priceDzd: 5500 }
    );
    expect(svcRes.blocked).toBe(false);
    expect(svcRes.riskLevel).toBe('low');
  });
});
