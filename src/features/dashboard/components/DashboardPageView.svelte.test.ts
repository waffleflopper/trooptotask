// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import DashboardPageView from './DashboardPageView.svelte';
import { createDashboardScreenModel } from '../read-model/dashboardScreenModel.svelte';
import type { DashboardPageData } from '$features/dashboard/contracts';
import type { DashboardAccess } from '../sections/dashboardAccess';
import { DASHBOARD_SECTIONS } from '../sections/dashboardSectionRegistry';
import type { Personnel } from '$features/personnel/contracts';
import type { TrainingType } from '$features/training/contracts';

vi.mock('$lib/utils/browserStorage', () => ({ getBrowserLocalStorage: () => globalThis.localStorage }));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	localStorage.clear();
});

const access: DashboardAccess = {
	can: () => true,
	isPrivileged: false
};
const updates = {
	refreshSummary: () => {},
	refreshTaskings: async () => {},
	retryTaskings: () => {},
	retryAdminAttention: () => {},
	putRecord: () => {}
};
const frame = {
	orgName: 'Test Unit',
	viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
	sections: [],
	access,
	updates
};

describe('Dashboard sections', () => {
	function pageData(): DashboardPageData {
		return {
			orgId: 'org-1',
			orgName: 'Test Unit',
			taskings: { status: 'off' },
			adminAttention: { status: 'off' },
			userId: 'user-1',
			viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
			disabledFeatures: [],
			dashboard: {
				workspaceKey: 'dashboard',
				data: {
					availabilityEntries: [],
					assignmentTypes: [],
					todayAssignments: [],
					range: { rangeStart: '2026-10-17', rangeEnd: '2026-11-03' },
					pinnedGroups: [],
					activeOnboardings: [],
					hasAnyOnboardingTemplate: true,
					ratingSchemeEntries: [
						{
							id: 'entry-1',
							ratedPersonId: 'p-1',
							evalType: 'NCOER',
							ratingPeriodEnd: '2027-06-30',
							workflowStatus: 'completed'
						}
					],
					personnel: [],
					groups: [],
					statusTypes: [],
					trainingTypes: [{ id: 'training-1', name: 'SHARP' } as TrainingType],
					lossWarningWindowDays: 180,
					strengthFloorPercent: 80,
					trainingReadinessGoalPercent: 90,
					awardTrackingAcknowledgedPersonnelIds: [],
					specialDays: []
				},
				hydration: { orgId: 'org-1' } as DashboardPageData['dashboard']['hydration']
			},
			trainingSummary: null,
			ictlSummary: null,
			summaryFailed: false,
			onboardingTrainingCompletions: []
		};
	}

	const onePerson = {
		id: 'p0',
		rank: 'SPC',
		lastName: 'Ames',
		firstName: 'A',
		mos: '68W',
		clinicRole: '',
		groupId: null,
		groupName: ''
	};
	const sources = {
		personnel: { items: [onePerson], loading: false },
		statusTypes: { items: [], loading: false },
		availability: { items: [], loading: false },
		dailyAssignments: { assignments: [], types: [], loading: false },
		groups: { items: [], loading: false },
		pinnedGroups: { list: [] }
	};

	function readinessTitles() {
		return within(screen.getByRole('list', { name: 'Readiness by feature' }))
			.getAllByRole('heading', { level: 3 })
			.map((heading) => heading.textContent?.trim());
	}

	describe('with a person expired on training', () => {
		const diaz: Personnel = {
			id: 'p1',
			slug: 'p1',
			rank: 'SPC',
			firstName: 'Pat',
			lastName: 'Diaz',
			mos: '68W',
			clinicRole: '',
			groupId: null,
			groupName: ''
		};
		const withPerson = { ...sources, personnel: { items: [diaz], loading: false } };
		const summaryFailure = createRawSnippet(() => ({
			render: () => '<div role="alert"><button type="button">Retry Dashboard</button></div>'
		}));

		it('calls Needs you incomplete and offers one Retry instead of reading as clear when the summary failed', () => {
			const ctx = createDashboardScreenModel({ ...pageData(), summaryFailed: true }, { sources: withPerson });

			render(DashboardPageView, { props: { ...frame, ctx, sections: DASHBOARD_SECTIONS, summaryFailure } });

			expect(screen.queryByText('Nothing needs you right now.')).toBeNull();
			expect(screen.getByText('Needs you is incomplete. Training items could not load.')).toBeTruthy();
			expect(screen.getAllByRole('button', { name: 'Retry Dashboard' })).toHaveLength(1);
			expect(readinessTitles()).toEqual(['Training', 'Critical tasks', 'Evaluations', 'Arriving and leaving']);
		});

		it('keeps the empty state and offers no Retry when the actor reads neither summary source', () => {
			const ctx = createDashboardScreenModel({ ...pageData(), summaryFailed: true }, { sources: withPerson });
			const noSummaryAccess: DashboardAccess = {
				isPrivileged: false,
				can: (action) =>
					action.id !== POLICY_ACTION_CATALOG.training.viewRecords.id &&
					action.id !== POLICY_ACTION_CATALOG.criticalTasks.viewReadiness.id
			};

			render(DashboardPageView, {
				props: { ...frame, ctx, sections: DASHBOARD_SECTIONS, access: noSummaryAccess, summaryFailure }
			});

			expect(screen.getByText('Nothing needs you right now.')).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Retry Dashboard' })).toBeNull();
		});
	});

	describe('when the strength band has nothing true to say', () => {
		const roster = ['Ames', 'Bell', 'Cruz', 'Diaz'].map((lastName) => ({
			id: lastName,
			rank: 'SPC',
			lastName,
			firstName: 'A',
			mos: '68W',
			clinicRole: '',
			groupId: null,
			groupName: ''
		}));
		const withRoster = { ...sources, personnel: { items: roster, loading: false } };

		it('says Calendar availability is withheld rather than counting everyone available, and drops On duty', () => {
			const noCalendar: DashboardAccess = {
				isPrivileged: false,
				can: (action) => action.id !== POLICY_ACTION_CATALOG.calendar.viewAvailability.id
			};
			const ctx = createDashboardScreenModel(pageData(), { sources: withRoster });

			render(DashboardPageView, { props: { ...frame, ctx, sections: DASHBOARD_SECTIONS, access: noCalendar } });

			const strength = screen.getByRole('region', { name: 'Strength' });
			expect(strength.textContent).toContain(
				'You do not have access to Calendar availability, so strength is not shown.'
			);
			expect(screen.queryByText('of 4')).toBeNull();
			expect(screen.queryByText('Everyone is available today.')).toBeNull();
			expect(screen.queryByRole('heading', { name: 'Tonight and tomorrow' })).toBeNull();
		});

		it('shows an empty roster as empty, not as everyone available', () => {
			const ctx = createDashboardScreenModel(pageData(), {
				sources: { ...sources, personnel: { items: [] } }
			});

			render(DashboardPageView, { props: { ...frame, ctx, sections: DASHBOARD_SECTIONS } });

			expect(screen.getByRole('region', { name: 'Strength' }).textContent).toContain('No active personnel yet.');
			expect(screen.queryByText('of 0')).toBeNull();
			expect(screen.queryByText('Everyone is available today.')).toBeNull();
		});
	});
});
