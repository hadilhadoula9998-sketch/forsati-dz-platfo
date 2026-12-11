import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CandidateMatchProfile, OpportunityCandidateInput } from './matching';
import {
  EMPTY_OPPORTUNITIES_MESSAGE_AR,
  EMPTY_OPPORTUNITIES_MESSAGE_FR,
  requestSmartMatches,
} from './matchingClient';

const mockedAppState = {
  lang: 'ar' as 'ar' | 'fr',
  user: null as { emailVerified: boolean; getIdToken: () => Promise<string> } | null,
  profile: null,
  publicUser: null,
  jobs: [] as Array<{
    id: string;
    title: string;
    companyName: string;
    professionCategory: string;
    employmentType: string;
    requiredSkills: string[];
    qualifications?: string;
    wilayaCode: string;
    description: string;
  }>,
  services: [] as Array<{
    id: string;
    title: string;
    category: string;
    wilayaCode: string;
    description: string;
  }>,
  loadingMarketplace: false,
  setActiveTab: () => {},
};

vi.mock('../context/AppContext', () => ({
  useApp: () => mockedAppState,
}));

import { MatchingView } from '../components/MatchingView';

const BASE_PROFILE: CandidateMatchProfile = {
  skills: ['React', 'TypeScript'],
  qualifications: 'ماستر إعلام آلي',
  experienceYears: 3,
  wilayaCode: '16',
  preferredWilayas: ['16'],
  preferredTypes: ['permanent'],
  availability: 'immediate',
};

const REAL_JOB_OPPORTUNITY: OpportunityCandidateInput = {
  id: 'real_job_16',
  kind: 'job',
  title: 'مهندس برمجيات React',
  category: 'tech_it',
  employmentType: 'permanent',
  requiredSkills: ['React', 'TypeScript'],
  wilayaCode: '16',
  description: 'تطوير واجهات ويب حديثة.',
};

describe('Smart Matching client flow & MatchingView UI states', () => {
  it('handles empty opportunities database cleanly without fabricating matches (auth + visitor)', async () => {
    const fetchCalls: Array<{ url: string; body: string }> = [];
    const emptyFetch: typeof fetch = async (input, init) => {
      fetchCalls.push({
        url: typeof input === 'string' ? input : input.toString(),
        body: String(init?.body || ''),
      });
      return new Response(
        JSON.stringify({
          mode: 'deterministic',
          hasPublishedOpportunities: false,
          containsSampleData: false,
          matches: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const authEmpty = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [],
      isEligibleVerified: true,
      getIdToken: async () => 'valid-firebase-id-token',
      fetchImpl: emptyFetch,
    });
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe('/api/match');
    expect(authEmpty).toEqual({
      status: 'empty',
      mode: 'deterministic',
      matches: [],
      error: null,
    });

    const visitorEmpty = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [],
      isEligibleVerified: false,
    });
    expect(visitorEmpty).toEqual({
      status: 'empty',
      mode: 'deterministic',
      matches: [],
      error: null,
    });
  });

  it('returns server matches on successful POST /api/match and filters out sample/demo items', async () => {
    let sentBody: { opportunities?: Array<{ id: string }> } = {};
    const successFetch: typeof fetch = async (_input, init) => {
      sentBody = JSON.parse(String(init?.body || '{}')) as { opportunities?: Array<{ id: string }> };
      return new Response(
        JSON.stringify({
          mode: 'ai_enhanced',
          hasPublishedOpportunities: true,
          containsSampleData: false,
          matches: [
            {
              opportunityId: 'real_job_16',
              score: 94,
              matchedSkills: ['React', 'TypeScript'],
              missingSkills: [],
              locationMatch: true,
              typeMatch: true,
              reasonsAr: ['تطابق قوي للمهارات والولاية.'],
              reasonsFr: ['Forte compatibilité compétences/wilaya.'],
              source: 'ai_enhanced',
            },
            {
              opportunityId: 'unexpected_sample_leak',
              score: 99,
              matchedSkills: [],
              missingSkills: [],
              locationMatch: true,
              typeMatch: true,
              reasonsAr: [],
              reasonsFr: [],
              source: 'deterministic',
              isSample: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const sampleFixture: OpportunityCandidateInput = {
      ...REAL_JOB_OPPORTUNITY,
      id: 'sample_job_ignored',
      title: 'مهندس برمجيات — نموذج تجريبي',
      isSample: true,
    };

    const outcome = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [sampleFixture, REAL_JOB_OPPORTUNITY],
      isEligibleVerified: true,
      getIdToken: async () => 'valid-token',
      fetchImpl: successFetch,
    });

    // Sample listing must never be sent to server for real user matching
    expect(sentBody.opportunities?.map((o) => o.id)).toEqual(['real_job_16']);
    expect(outcome.status).toBe('ready');
    if (outcome.status === 'ready') {
      expect(outcome.mode).toBe('ai_enhanced');
      expect(outcome.matches).toHaveLength(1);
      expect(outcome.matches[0].opportunityId).toBe('real_job_16');
      expect(outcome.matches[0].score).toBe(94);
    }
  });

  it('surfaces clear error state on network or HTTP failure and recovers on retry', async () => {
    const networkFailFetch: typeof fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const netErr = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [REAL_JOB_OPPORTUNITY],
      isEligibleVerified: true,
      getIdToken: async () => 'valid-token',
      fetchImpl: networkFailFetch,
    });
    expect(netErr.status).toBe('error');
    if (netErr.status === 'error') {
      expect(netErr.errorCode).toBe('NETWORK_ERROR');
      expect(netErr.errorMessageAr).toContain('تعذّر الاتصال بالخادم');
      expect(netErr.matches).toEqual([]);
    }

    const serverErrFetch: typeof fetch = async () => new Response('Service Unavailable', { status: 503 });
    const httpErr = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [REAL_JOB_OPPORTUNITY],
      isEligibleVerified: true,
      getIdToken: async () => 'valid-token',
      fetchImpl: serverErrFetch,
    });
    expect(httpErr.status).toBe('error');
    if (httpErr.status === 'error') {
      expect(httpErr.errorCode).toBe('HTTP_503');
      expect(httpErr.errorMessageAr).toContain('إعادة المحاولة');
    }

    // Retry succeeds cleanly
    const retryOk = await requestSmartMatches({
      profile: BASE_PROFILE,
      opportunities: [REAL_JOB_OPPORTUNITY],
      isEligibleVerified: true,
      getIdToken: async () => 'valid-token',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            mode: 'deterministic',
            hasPublishedOpportunities: true,
            matches: [
              {
                opportunityId: 'real_job_16',
                score: 88,
                matchedSkills: ['React', 'TypeScript'],
                missingSkills: [],
                locationMatch: true,
                typeMatch: true,
                reasonsAr: ['تطابق 2 من أصل 2 مهارات مطلوبة.'],
                reasonsFr: ['2 sur 2 compétences correspondantes.'],
                source: 'deterministic',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    expect(retryOk.status).toBe('ready');
  });

  it('renders exact Arabic empty message, loading indicator, and excludes demo results in MatchingView', () => {
    // 1. Empty DB renders required Arabic message without mentioning demo samples
    mockedAppState.lang = 'ar';
    mockedAppState.loadingMarketplace = false;
    mockedAppState.jobs = [];
    mockedAppState.services = [];

    const emptyHtml = renderToStaticMarkup(React.createElement(MatchingView));
    expect(emptyHtml).toContain(EMPTY_OPPORTUNITIES_MESSAGE_AR);
    expect(emptyHtml).not.toContain('نموذج تجريبي');
    expect(emptyHtml).toContain('تحديث التوافق');

    // 2. Even if sample/demo items exist in state, real users must NOT see sample items
    mockedAppState.jobs = [
      {
        id: 'sample_in_state',
        title: 'مهندس برمجيات — نموذج تجريبي',
        companyName: 'شركة (نموذج تجريبي)',
        professionCategory: 'tech_it',
        employmentType: 'permanent',
        requiredSkills: ['React'],
        wilayaCode: '16',
        description: 'عرض تجريبي',
      },
    ];
    const sampleExcludedHtml = renderToStaticMarkup(React.createElement(MatchingView));
    expect(sampleExcludedHtml).toContain(EMPTY_OPPORTUNITIES_MESSAGE_AR);
    expect(sampleExcludedHtml).not.toContain('sample_in_state');

    // 3. Loading state renders visible spinner & Arabic progress text
    mockedAppState.loadingMarketplace = true;
    const loadingHtml = renderToStaticMarkup(React.createElement(MatchingView));
    expect(loadingHtml).toContain('جاري فحص الفرص المنشورة وتحديث نتائج التوافق');
    expect(loadingHtml).toContain('جاري التحديث...');

    // 4. French empty state also works cleanly
    mockedAppState.lang = 'fr';
    mockedAppState.loadingMarketplace = false;
    mockedAppState.jobs = [];
    const frHtml = renderToStaticMarkup(React.createElement(MatchingView));
    expect(frHtml).toContain(EMPTY_OPPORTUNITIES_MESSAGE_FR);
  });
});
