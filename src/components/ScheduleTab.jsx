import React, { useState, useRef } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import {
  Calendar,
  Clock,
  MapPin,
  Shirt,
  Plus,
  Share2,
  CalendarCheck,
  CalendarPlus,
  FileSpreadsheet,
  UploadCloud,
  Users,
  Edit2,
  Trash2,
  Play,
  ClipboardList,
  Cookie,
  Apple,
  Flag,
  Wrench,
  AlertCircle,
  ExternalLink,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import {
  formatMatchDate,
  formatTimeString,
  formatParentMemo,
  generateIcsEvent,
  generateSeasonIcs,
  calculateVolunteerStats,
  exportScheduleCsv,
  toDateOnly,
} from '@/modules/schedule';
import { downloadTextFile } from '@/modules/export';
import { copyText } from '@/modules/clipboard';
import { cn } from '@/lib/utils';
import { PracticeList } from '@/components/PracticeList';
import { toast } from 'sonner';

export function ScheduleTab({
  fixtures = [],
  players = [],
  teamName = 'Our Team',
  ageDivision = '10U',
  onAddFixture,
  onEditFixture,
  onDeleteFixture,
  onGenerateLineupForFixture,
  onLaunchMatchdayForFixture,
  onImportScheduleFile,
  practices = [],
  onAddPractice,
  onEditPractice,
}) {
  const [filter, setFilter] = useState('all'); // 'all' | 'upcoming' | 'completed'
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  const fileInputRef = useRef(null);

  const volunteerStats = calculateVolunteerStats(fixtures, players);

  // Sort fixtures chronologically
  const sortedFixtures = [...(fixtures || [])].sort((a, b) => {
    const dateA = a.gameDate || '';
    const dateB = b.gameDate || '';
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return (a.gameTime || '').localeCompare(b.gameTime || '');
  });

  const nowStr = toDateOnly();

  const upcomingFixtures = sortedFixtures.filter(
    (f) => f.status === 'upcoming' && (f.gameDate >= nowStr || !f.status || f.status === 'upcoming')
  );
  const completedFixtures = sortedFixtures.filter((f) => f.status === 'completed' || (f.status !== 'canceled' && f.gameDate < nowStr));

  const filteredFixtures = sortedFixtures.filter((f) => {
    if (filter === 'upcoming') return f.status === 'upcoming' || (f.status !== 'completed' && f.status !== 'canceled' && f.gameDate >= nowStr);
    if (filter === 'completed') return f.status === 'completed' || (f.status !== 'canceled' && f.gameDate < nowStr);
    return true;
  });

  // Next upcoming match spotlight
  const nextMatch = upcomingFixtures[0] || (sortedFixtures.length > 0 ? sortedFixtures[0] : null);

  const handleShareMemo = async (fixture) => {
    const memo = formatParentMemo(fixture, teamName);
    if (await copyText(memo)) toast.success('📋 Match reminder memo copied to clipboard!');
    else toast.error('Could not copy the match reminder');
  };

  const handleDownloadSingleIcs = (fixture) => {
    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Shinguard//Match Calendar//EN',
      'CALSCALE:GREGORIAN',
      generateIcsEvent(fixture, teamName, ageDivision),
      'END:VCALENDAR',
    ].join('\r\n');

    const cleanOpponent = (fixture.opponent || 'match').toLowerCase().replace(/[^a-z0-9]/g, '-');
    downloadTextFile(`match-${cleanOpponent}-${fixture.gameDate || 'game'}.ics`, icsContent, 'text/calendar;charset=utf-8');
    toast.success('📅 Match calendar (.ics) downloaded!');
  };

  const handleDownloadSeasonIcs = () => {
    if (!fixtures || fixtures.length === 0) {
      toast.error('No fixtures scheduled to export.');
      return;
    }
    const icsContent = generateSeasonIcs(fixtures, teamName, ageDivision);
    const cleanTeam = teamName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    downloadTextFile(`${cleanTeam}-season-schedule.ics`, icsContent, 'text/calendar;charset=utf-8');
    toast.success('📅 Full season calendar (.ics) downloaded!');
  };

  const handleExportCsv = () => {
    if (!fixtures || fixtures.length === 0) {
      toast.error('No fixtures to export.');
      return;
    }
    const csvContent = exportScheduleCsv(fixtures, teamName);
    const cleanTeam = teamName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    downloadTextFile(`${cleanTeam}-schedule.csv`, csvContent, 'text/csv;charset=utf-8');
    toast.success('📊 Schedule CSV downloaded!');
  };

  const handleUploadScheduleClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (onImportScheduleFile) {
      onImportScheduleFile(file);
    }
    // Clear input so the same file can be uploaded again if needed
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Next Match Spotlight Hero */}
      {nextMatch && (
        <Card className="border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card shadow-sm overflow-hidden">
          <CardHeader className="pb-3 border-b bg-primary/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge className="bg-primary text-primary-foreground text-xs px-2.5 py-0.5">
                  <Sparkles className="h-3 w-3 mr-1" /> Next Matchday Spotlight
                </Badge>
                <Badge variant="outline" className="text-xs bg-background">
                  {nextMatch.homeAway === 'away' ? '✈️ Away Match' : '🏠 Home Match'}
                </Badge>
              </div>
              <div className="text-xs font-semibold text-primary flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                {formatMatchDate(nextMatch.gameDate, nextMatch.gameTime, 'long')}
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                  <span className="text-primary">{teamName}</span>
                  <span className="text-muted-foreground font-normal text-base sm:text-lg">vs</span>
                  <span>{nextMatch.opponent}</span>
                </h3>

                {nextMatch.location && (
                  <div className="flex items-center gap-1.5 text-xs sm:text-sm text-muted-foreground mt-1.5">
                    <MapPin className="h-4 w-4 text-rose-500 shrink-0" />
                    <span>{nextMatch.location}</span>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(nextMatch.location)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-primary hover:underline ml-1"
                      title="Open in Google Maps"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>

              {/* Jersey Chip */}
              {nextMatch.jerseyColor && (
                <div className="flex items-center gap-2 self-start sm:self-auto bg-muted/60 px-3 py-1.5 rounded-lg border">
                  <Shirt className="h-4 w-4 text-primary" />
                  <span className="text-xs font-medium">
                    Jersey: <strong className="text-foreground">{nextMatch.jerseyColor}</strong>
                  </span>
                </div>
              )}
            </div>

            {/* Volunteer Duty Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t text-xs">
              <div className="p-2 rounded bg-muted/40 border">
                <div className="text-muted-foreground flex items-center gap-1 mb-0.5">
                  <Apple className="h-3.5 w-3.5 text-orange-500" /> Halftime Fruit
                </div>
                <div className="font-semibold truncate">
                  {nextMatch.fruitParent ? (
                    <span className="text-foreground">{nextMatch.fruitParent}</span>
                  ) : (
                    <span className="text-amber-800 dark:text-amber-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Unassigned
                    </span>
                  )}
                </div>
              </div>

              <div className="p-2 rounded bg-muted/40 border">
                <div className="text-muted-foreground flex items-center gap-1 mb-0.5">
                  <Cookie className="h-3.5 w-3.5 text-amber-500" /> Post-Game Snack
                </div>
                <div className="font-semibold truncate">
                  {nextMatch.snackParent ? (
                    <span className="text-foreground">{nextMatch.snackParent}</span>
                  ) : (
                    <span className="text-amber-800 dark:text-amber-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Unassigned
                    </span>
                  )}
                </div>
              </div>

              <div className="p-2 rounded bg-muted/40 border">
                <div className="text-muted-foreground flex items-center gap-1 mb-0.5">
                  <Flag className="h-3.5 w-3.5 text-emerald-500" /> Referee / Lines
                </div>
                <div className="font-semibold truncate text-foreground">
                  {nextMatch.refereeDuty || <span className="text-muted-foreground font-normal">Optional</span>}
                </div>
              </div>

              <div className="p-2 rounded bg-muted/40 border">
                <div className="text-muted-foreground flex items-center gap-1 mb-0.5">
                  <Wrench className="h-3.5 w-3.5 text-blue-500" /> Field Setup
                </div>
                <div className="font-semibold truncate text-foreground">
                  {nextMatch.fieldSetup || <span className="text-muted-foreground font-normal">Optional</span>}
                </div>
              </div>
            </div>

            {/* Quick Action Toolbar for Next Match */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button
                size="sm"
                className="flex items-center gap-1.5 text-xs font-semibold"
                onClick={() => onGenerateLineupForFixture && onGenerateLineupForFixture(nextMatch)}
              >
                <ClipboardList className="h-4 w-4" /> Generate Lineup
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="flex items-center gap-1.5 text-xs font-semibold"
                onClick={() => onLaunchMatchdayForFixture && onLaunchMatchdayForFixture(nextMatch)}
              >
                <Play className="h-4 w-4 fill-current text-primary" /> Live Matchday
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex items-center gap-1.5 text-xs"
                onClick={() => handleShareMemo(nextMatch)}
              >
                <Share2 className="h-3.5 w-3.5 text-muted-foreground" /> Copy Parent Memo
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex items-center gap-1.5 text-xs"
                onClick={() => handleDownloadSingleIcs(nextMatch)}
              >
                <CalendarPlus className="h-3.5 w-3.5 text-muted-foreground" /> Add to Calendar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Season Stats & Volunteer Coverage summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="shadow-sm">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-lg bg-primary/10 text-primary">
              <CalendarCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight">
                {fixtures.length}
              </div>
              <div className="text-xs text-muted-foreground">
                Matches Scheduled ({upcomingFixtures.length} upcoming)
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-lg bg-amber-500/10 text-amber-800 dark:text-amber-400">
              <Cookie className="h-6 w-6" />
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight">
                {volunteerStats.snackCoveragePct === null ? '—' : `${volunteerStats.snackCoveragePct}%`}
              </div>
              <div className="text-xs text-muted-foreground">
                {/*
                  * totalGames, not fixtures.length: the percentage above is over
                  * the matches that count, and a canceled one is not among them,
                  * so the label would otherwise disagree with the number beside
                  * it. The `|| 1` this replaced rendered "0/1 assigned" under a
                  * 100% that came from an empty season.
                  */}
                {volunteerStats.snackCoveragePct === null
                  ? 'Snack Coverage (no matches scheduled)'
                  : `Snack Coverage (${volunteerStats.totalGames - volunteerStats.unassignedSnackFixtures}/${volunteerStats.totalGames} assigned)`}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-lg bg-emerald-500/10 text-emerald-800 dark:text-emerald-400">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight" id="volunteerFamiliesCount">
                {players.length === 0
                  ? '—'
                  : `${(volunteerStats.assignedRosterPlayers || volunteerStats.assignedPlayers).length}/${players.length}`}
              </div>
              <div className="text-xs text-muted-foreground">
                {players.length === 0
                  ? 'Families Participating (no players on roster)'
                  : 'Families Participating'}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <PracticeList practices={practices} onAdd={onAddPractice} onEdit={onEditPractice} />

      {/* Fixtures List Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
        {/* flex-wrap: the segmented filter and the Volunteer Duty Matrix button
            together need 380px, and this row is 358px on a phone. Without it
            the button's own label is clipped and the whole page scrolls
            sideways — measured at 396px against a 390px viewport. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-muted p-1 text-muted-foreground">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-all',
                filter === 'all' && 'bg-background text-foreground shadow-sm'
              )}
            >
              All ({sortedFixtures.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('upcoming')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-all',
                filter === 'upcoming' && 'bg-background text-foreground shadow-sm'
              )}
            >
              Upcoming ({upcomingFixtures.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('completed')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-all',
                filter === 'completed' && 'bg-background text-foreground shadow-sm'
              )}
            >
              Completed ({completedFixtures.length})
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsMatrixOpen(!isMatrixOpen)}
            className="text-xs h-8 flex w-full items-center justify-center gap-1.5 sm:w-auto sm:justify-start"
          >
            <Users className="h-3.5 w-3.5 text-primary" />
            {isMatrixOpen ? 'Hide Volunteer Matrix' : 'Volunteer Duty Matrix'}
          </Button>
        </div>

        {/* The same ragged wrap the roster toolbar had: four buttons of four
            widths on three lines, "Volunteer Duty Matrix" alone on the first.
            Equal columns below sm:, the original wrapping row above it. */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".ics,.ical,.csv,.tsv,.txt,text/calendar,text/csv"
            className="hidden"
            id="scheduleFileInput"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={handleUploadScheduleClick}
            className="text-xs h-8 flex w-full items-center justify-center gap-1.5 sm:w-auto sm:justify-start"
            title="Import season schedule from iCalendar (.ics) or CSV spreadsheet"
            id="importScheduleBtn"
          >
            <UploadCloud className="h-3.5 w-3.5 text-primary" /> Import Schedule
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadSeasonIcs}
            className="text-xs h-8 flex w-full items-center justify-center gap-1.5 sm:w-auto sm:justify-start"
            title="Export full season schedule to Apple/Google Calendar"
          >
            <Calendar className="h-3.5 w-3.5" /> Export Calendar (.ics)
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            className="text-xs h-8 flex w-full items-center justify-center gap-1.5 sm:w-auto sm:justify-start"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
          </Button>
          <Button
            size="sm"
            onClick={onAddFixture}
            className="text-xs h-8 flex w-full items-center justify-center gap-1.5 font-semibold sm:w-auto sm:justify-start"
          >
            <Plus className="h-4 w-4" /> Add Match
          </Button>
        </div>
      </div>

      {/* Volunteer Duty Matrix Drawer / Panel */}
      {isMatrixOpen && (
        <Card className="border-primary/20 bg-card shadow-sm animate-in fade-in duration-200">
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" /> Season Volunteer Duty Roster
              </CardTitle>
              <Badge variant="outline" className="text-xs">
                {volunteerStats.unassignedPlayers.length} families not yet assigned
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-4">
            <ScrollArea className="w-full overflow-x-auto" id="volunteerDutyTable">
                <table className="w-max text-xs text-left min-w-full">
                  <thead className="bg-muted/50 text-muted-foreground uppercase text-[10px] tracking-wider border-b">
                    <tr>
                      <th className="sticky left-0 z-20 bg-card border-r p-2 whitespace-nowrap">Player / Family</th>
                      <th className="p-2 text-center whitespace-nowrap">Halftime Fruit</th>
                      <th className="p-2 text-center whitespace-nowrap">Post-Game Snack</th>
                      <th className="p-2 text-center whitespace-nowrap">Referee / Lines</th>
                      <th className="p-2 text-center whitespace-nowrap">Field Setup</th>
                      <th className="p-2 text-center whitespace-nowrap">Total Duties</th>
                      <th className="p-2 whitespace-nowrap">Assigned Matches</th>
                    </tr>
                  </thead>
                <tbody className="divide-y divide-border">
                  {volunteerStats.playerList.map((playerStat) => (
                    <tr key={playerStat.name} className="hover:bg-muted/30 transition-colors">
                      <td className="sticky left-0 z-10 bg-card border-r p-2 font-medium text-foreground whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{playerStat.name}</span>
                          {playerStat.totalDuties === 0 && (
                            <Badge variant="secondary" className="text-[10px] py-0 px-1 font-normal bg-amber-500/10 text-amber-800 dark:text-amber-400">
                              Needs Duty
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-2 text-center">{playerStat.fruitCount || '-'}</td>
                      <td className="p-2 text-center">{playerStat.snackCount || '-'}</td>
                      <td className="p-2 text-center">{playerStat.refereeCount || '-'}</td>
                      <td className="p-2 text-center">{playerStat.fieldSetupCount || '-'}</td>
                      <td className="p-2 text-center font-bold">
                        <Badge
                          variant={playerStat.totalDuties > 0 ? 'default' : 'outline'}
                          className="text-[11px] px-2 py-0"
                        >
                          {playerStat.totalDuties}
                        </Badge>
                      </td>
                      <td className="p-2 text-muted-foreground text-[11px]">
                        {playerStat.assignments.length > 0
                          ? playerStat.assignments.map((a, i) => `${a.duty} vs ${a.opponent} (${a.date})`).join(', ')
                          : 'None'}
                      </td>
                    </tr>
                  ))}
                  {volunteerStats.playerList.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-4 text-center text-muted-foreground">
                        No players on roster. Add players to track volunteer family duties.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          </CardContent>
        </Card>
      )}

      {/* Match Fixtures Cards */}
      <div className="space-y-3">
        {filteredFixtures.length === 0 ? (
          fixtures.length === 0 ? (
            <Card className="border-dashed p-8 text-center bg-card/50">
              <Calendar className="h-10 w-10 text-muted-foreground mx-auto mb-3 opacity-60" />
              <h4 className="text-base font-semibold text-foreground">No matches scheduled</h4>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1 mb-4">
                Add your upcoming AYSO season games to manage kickoff times, locations, jersey colors, and snack duty rotations.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={onAddFixture} className="text-xs">
                  <Plus className="h-4 w-4 mr-1" /> Schedule First Match
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleUploadScheduleClick}
                  className="text-xs"
                >
                  <UploadCloud className="h-4 w-4 mr-1" /> Import Calendar (.ics / CSV)
                </Button>
              </div>
            </Card>
          ) : filter === 'completed' ? (
            <Card className="border-dashed p-8 text-center bg-card/50" id="completedEmptyState">
              <CalendarCheck className="h-10 w-10 text-muted-foreground mx-auto mb-3 opacity-60" />
              <h4 className="text-base font-semibold text-foreground">No completed matches yet</h4>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1 mb-4">
                Matches marked completed will appear here with final scores and volunteer duties. You currently have {upcomingFixtures.length} upcoming {upcomingFixtures.length === 1 ? 'match' : 'matches'}.
              </p>
              <div className="flex justify-center">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setFilter('upcoming')}
                  className="text-xs"
                  id="viewUpcomingMatchesBtn"
                >
                  View Upcoming Matches ({upcomingFixtures.length})
                </Button>
              </div>
            </Card>
          ) : (
            <Card className="border-dashed p-8 text-center bg-card/50" id="upcomingEmptyState">
              <CalendarCheck className="h-10 w-10 text-muted-foreground mx-auto mb-3 opacity-60" />
              <h4 className="text-base font-semibold text-foreground">All scheduled matches completed</h4>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1 mb-4">
                You have completed all {completedFixtures.length} {completedFixtures.length === 1 ? 'match' : 'matches'} on your schedule.
              </p>
              <div className="flex justify-center">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setFilter('completed')}
                  className="text-xs"
                  id="viewCompletedMatchesBtn"
                >
                  View Completed Matches ({completedFixtures.length})
                </Button>
              </div>
            </Card>
          )
        ) : (
          filteredFixtures.map((fixture) => {
            const isCompleted = fixture.status === 'completed';
            const isCanceled = fixture.status === 'canceled';

            return (
              <Card
                key={fixture.id || `${fixture.gameDate}-${fixture.opponent}`}
                className={cn(
                  'transition-all hover:border-primary/40 bg-card shadow-sm',
                  isCompleted && 'bg-muted/20',
                  isCanceled && 'bg-muted/20'
                )}
              >
                <CardContent className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  {/* Left: Date badge + Opponent info */}
                  <div className="flex items-start gap-3 sm:gap-4 flex-1">
                    {/* Date Block */}
                    <div className="flex flex-col items-center justify-center rounded-lg bg-primary/10 text-primary px-3 py-2 shrink-0 min-w-[70px] text-center border border-primary/20">
                      <span className="text-[10px] font-bold uppercase tracking-wider">
                        {formatMatchDate(fixture.gameDate, '', 'short').split(' ')[0]}
                      </span>
                      <span className="text-lg font-black leading-tight">
                        {fixture.gameDate ? fixture.gameDate.split('-')[2] : '—'}
                      </span>
                      <span className="text-[10px] text-foreground font-medium">
                        {fixture.gameTime ? formatTimeString(fixture.gameTime) : 'TBD'}
                      </span>
                    </div>

                    {/* Match Info */}
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('text-base font-bold', isCanceled ? 'text-muted-foreground line-through' : 'text-foreground')}>
                          vs {fixture.opponent}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            'text-[10px] font-semibold px-2 py-0',
                            fixture.homeAway === 'away'
                              ? 'bg-sky-500/10 text-sky-800 border-sky-300 dark:text-sky-400'
                              : 'bg-emerald-500/10 text-emerald-800 border-emerald-300 dark:text-emerald-400'
                          )}
                        >
                          {fixture.homeAway === 'away' ? '✈️ Away' : '🏠 Home'}
                        </Badge>
                        {isCompleted && (
                          <Badge variant="secondary" className="text-[10px] py-0">
                            Completed
                          </Badge>
                        )}
                        {isCanceled && (
                          <Badge variant="destructive" className="text-[10px] py-0">
                            Canceled
                          </Badge>
                        )}
                      </div>

                      {/* Location & Jersey */}
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        {fixture.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-rose-500" />
                            {fixture.location}
                          </span>
                        )}
                        {fixture.jerseyColor && (
                          <span className="flex items-center gap-1">
                            <Shirt className="h-3.5 w-3.5 text-primary" />
                            Jersey: <span className="font-medium text-foreground">{fixture.jerseyColor}</span>
                          </span>
                        )}
                      </div>

                      {/* Volunteer duty badges */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                        {fixture.fruitParent ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-800 dark:text-orange-300 font-medium">
                            <Apple className="h-3 w-3" /> Fruit: {fixture.fruitParent}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-400 font-medium">
                            <Apple className="h-3 w-3" /> Fruit: Unassigned
                          </span>
                        )}

                        {fixture.snackParent ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-300 font-medium">
                            <Cookie className="h-3 w-3" /> Snack: {fixture.snackParent}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-400 font-medium">
                            <Cookie className="h-3 w-3" /> Snack: Unassigned
                          </span>
                        )}

                        {fixture.refereeDuty && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-medium">
                            <Flag className="h-3 w-3" /> Ref: {fixture.refereeDuty}
                          </span>
                        )}
                      </div>

                      {/* Coach Note */}
                      {fixture.notes && (
                        <p className="text-xs text-muted-foreground italic pt-0.5">
                          "{fixture.notes}"
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 sm:self-center shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0">
                    <Button
                      size="sm"
                      variant="default"
                      className="text-xs h-8 flex items-center gap-1 font-semibold"
                      onClick={() => onGenerateLineupForFixture && onGenerateLineupForFixture(fixture)}
                      title="Generate or edit lineup for this match"
                    >
                      <ClipboardList className="h-3.5 w-3.5" /> Lineup
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="text-xs h-8 flex items-center gap-1"
                      onClick={() => onLaunchMatchdayForFixture && onLaunchMatchdayForFixture(fixture)}
                      title="Launch live matchday mode for this game"
                    >
                      <Play className="h-3.5 w-3.5 fill-current text-primary" /> Live
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-8 px-2"
                      onClick={() => handleShareMemo(fixture)}
                      title="Copy parent reminder memo to clipboard"
                      aria-label={`Copy parent reminder memo for match against ${fixture.opponent || 'opponent'}`}
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-8 px-2"
                      onClick={() => handleDownloadSingleIcs(fixture)}
                      title="Download calendar (.ics) invite"
                      aria-label={`Download calendar invite for match against ${fixture.opponent || 'opponent'}`}
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs h-8 px-2 text-muted-foreground hover:text-foreground"
                      onClick={() => onEditFixture && onEditFixture(fixture)}
                      title="Edit match details"
                      aria-label={`Edit match details for match against ${fixture.opponent || 'opponent'}`}
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs h-8 px-2 text-muted-foreground hover:text-destructive"
                      onClick={() => onDeleteFixture && onDeleteFixture(fixture)}
                      title="Delete match"
                      aria-label={`Delete match against ${fixture.opponent || 'opponent'}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
