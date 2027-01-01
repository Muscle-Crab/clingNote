<template>
  <div ref="scrollContainer" class="app-root" :class="[{ 'has-bg-anim': bgAnim !== 'none', 'is-dragging': isDraggingTask, 'reorder-active': isDraggingTask || reorderSettling }, appTheme ? 'theme-' + appTheme : '']">
    <BackgroundLayer :anim="bgAnim" :force-motion="bgPrefs.forceMotion" />
        <FocusMode v-if="focusScreenTask" :task="focusScreenTask" :coach="focusCoach" :enabled="focusModeOn" :busy="focusDoneBusy" :error="focusDoneError" @close="dismissFocusScreen" @pause="focusScreenPause" @resume="focusScreenResume" @end="focusScreenEnd" @done="focusScreenComplete" @toggle-step="focusScreenToggle" @set-mode="focusScreenSetMode" />
    <div class="safe-top-scrim" aria-hidden="true"></div>
    <BackgroundPanel :open="showBackground" @close="showBackground = false" />
    <BreakPill v-if="(gpOn && isViewingToday) || bkDemo" :mode="bkDemo ? bkDemo.mode : bkMode" :min="bkDemo ? bkDemo.min : (gpBank || 20)" :left="bkDemo ? bkDemo.left : bkLeft" @take="gpTakeBreak" @collapse="bkCollapse" />


    <!-- Loading Screen -->
    <div v-if="isLoading" class="splash-screen">
      <div class="splash-inner">
        <div class="splash-logo"><img class="splash-app-icon" src="/app-icon-robot.png" alt="ClingNote" width="64" height="64" draggable="false"></div>
        <h1 class="splash-title">Welcome back</h1>
        <p class="splash-sub">Preparing your workspace...</p>
        <div class="splash-loader">
          <div class="splash-bar"></div>
        </div>
      </div>
    </div>

    <div v-else class="content-wrap">

      <!-- ─── Calendar & Progress ─── -->
      <section class="calendar-section">
        <div class="hero-scene" aria-hidden="true"><HeroAmbience :img="bgImg" :anim="bgAnim" :force-motion="bgPrefs.forceMotion" /></div>
        <header class="hero">
          <div class="hero-text">
            <p class="hero-date">{{ currentDate }}</p>
            <h1 class="hero-title">{{ heroTitleParts.lead }}<span class="hero-accent">{{ heroTitleParts.accent }}</span></h1>
            <p class="hero-sub">{{ daysLeftInYear }} days left this year</p>
            <button type="button" class="bg-pill" data-test="open-background-pill" aria-label="Background: animation and music" @click="gatePro(_proRouter, 'background') && (showBackground = true)">🎧 Background<span class="bg-pill-sub">picture · snow · rain · music</span></button>
          </div>
          <div ref="heroMenuEl" class="hero-menu">
            <button type="button" class="hero-menu-btn" :aria-label="noticeCount ? noticeCount + ' updates and day menu' : 'Day menu'" :aria-expanded="menuOpen ? 'true' : 'false'" @click="menuOpen = !menuOpen">
              <i class="fas fa-bell" aria-hidden="true"></i>
              <span v-if="noticeCount" class="hero-badge" :class="{ 'hero-badge--alert': disciplineWarning === '30m' || bossLines.some((l) => l.kind === 'evening' || l.kind === 'watching') }">{{ noticeCount }}</span>
            </button>
            <div v-if="menuOpen" class="hero-menu-pop" role="dialog" aria-label="Updates and day menu">
              <div v-if="noticeCount || isViewingToday" class="hero-notices">
                <div v-if="disciplineWarning && !(strictOn && !bossHidden && (bossLines.length || verdictScreen))" class="disc-warning home-notice" :class="'disc-warning--' + disciplineWarning" role="alert">
        ⚠️ {{ disciplineWarning === '30m' ? '30 minutes' : '2 hours' }} until your {{ disciplineSettings.deadline }} deadline — {{ streakProgress }}/{{ DAILY_STREAK_MIN }} done
      </div>
                <BossPanel v-if="strictOn && !bossHidden && !gpQuiet && (bossLines.length || verdictScreen)" class="home-notice" :lines="bossLines" :verdict="verdictScreen"
                 @dismiss="bossHidden = true" @dismiss-line="idleNudge = null" @ack-verdict="dismissVerdict" @roll="bossRoll()" />
                <MorningReport v-if="proNow && morningRecap && isViewingToday" class="home-notice" :recap="morningRecap" :strict="isStrictMode" :goal="strictGoal" :goal-why="gpOn ? gpGoalWhy : ''" :penalty-note="gpOn ? gpPenaltyNote : ''" :mood="todayMood" :name="firstNameForBoss" @mood="setMood" @goal="setGoal" @close="morningRecap = null" />
                <LoadSummary v-if="isViewingToday" :load="todayLoad" :expanded="showSchedule" @toggle="showSchedule = !showSchedule" />
              </div>
              <div class="hero-menu-items" @click="menuOpen = false">
              <button type="button" class="hero-menu-item" @click="openShutdown">🌙 Shutdown day</button>
              <button v-if="daySession.started && !daySession.ended" type="button" class="hero-menu-item" @click="endDay">■ End day<span v-if="daySession.startedAtText" class="hero-menu-meta"> · started {{ daySession.startedAtText }}</span></button>
              <router-link to="/upcoming" class="hero-menu-item">📅 Upcoming</router-link>
              <router-link v-if="!hideUgc" to="/rankings" class="hero-menu-item">🏆 Rankings</router-link>
              <router-link to="/discipline" class="hero-menu-item">⚔️ Discipline Mode</router-link>
              <button type="button" class="hero-menu-item" data-test="open-background" @click="gatePro(_proRouter, 'background') && (showBackground = true)">🎧 Background<small v-if="!proNow"> 🔒</small></button>
              <button type="button" class="hero-menu-item" @click="showSchedule = !showSchedule">🗓 {{ showSchedule ? 'Hide' : 'Show' }} schedule</button>
              </div>
            </div>
          </div>
        </header>

        <DayTabs :days="tabDays" :selected-index="selectedDayIndex" :scheduled-counts="scheduledCounts" @select="handleDayTabClick" />

        <WakeAlarmPrompt v-if="isViewingToday" />
        <EightHourCard v-if="lockInToday || eh.lock.value" :tasks="ehTasks" :start-error="ehStartError" @retry="syncAfterAuth" @start="openDayPrompt" :locked="!proNow && !eh.lock.value" @pro="gatePro(_proRouter, 'lockIn')" @give-up="giveUpSession" />
        <SessionEndPrompt v-if="isViewingToday" :running="sessionRunning" :prompt="showEndPrompt" :points="shownSessionPts" :goal="shownSessionTarget" @end="endSessionManual" @keep="keepSessionGoing" />
        <PlanDaySheet v-if="planOpen" :tasks="dayTasks" :busy="planBusy" :error="planError" @previewed="onPlanPreviewed" @confirm="onPlanConfirm" @close="planOpen = false" />
        <DayTemplatesSheet v-if="tplOpen" :templates="dayTemplates" :task-count="templateItemCount" :busy="tplBusy" :error="tplError" :note="tplNote" @apply="applyDayTemplate" @save="saveDayTemplate" @remove="removeDayTemplate" @close="tplOpen = false" />
        <DayStartPrompt v-if="dayPromptOpen" :initial-hours="eh.hoursPref.value" :now-ms="eh.nowMs" :tz="eh.plan.value?.tz || ''" :busy="ehBusy" :error="ehStartError" :tasks="todayTasksForTarget" :stats="eh.stats.value" :earned="pointsAccumulated || 0" @confirm="confirmDayStart" @skip="skipLockIn" :can-lock="lockAvailable()" :apps="sessionAppsPick" @pick-apps="pickSessionApps"><template #checkin><CheckinRow :value="checkin" @pick="saveCheckin" /></template></DayStartPrompt>

        <ProgressBar :locked="!proNow" @pro="gatePro(_proRouter, 'points')" :percentage="calculateCompletionPercentage()" :milestones="milestones" :done="completedTaskCount || 0" :total="bucketDayTasks.length"
                     :streak="streak" :streak-status="streakStatus" :streak-progress="streakProgress" :streak-min="DAILY_STREAK_MIN" :freezes="streakFreezes" :points="shownCardPts" :target="shownSessionTarget" :session-key="sessionGateKey" :points-caption="sessionCardPts != null ? 'This session' : 'Today'" :today-points="sessionCardPts != null ? todayCardPts : null" :off-today="isViewingToday && offToday" :uid="userId || ''" :hold="!!rewardScreen || !!lossScreen" />

      </section>
      <ClingAdBanner :slot="0" />
      <ShutdownPrompt class="home-notice" :suggest="false" :open="shutdownOpen" :done="shutdownDone" :open-tasks="shutdownOpenTasks"
                      :busy="shutdownBusy"
                      @start="openShutdown" @dismiss="shutdownDismissed = true" @close="shutdownOpen = false" @finish="finishShutdown" />


      <DramaOverlay v-if="lossScreen" variant="lost" title="Streak lost" button="I'll do better"
                    :subtitle="lossScreen.reason ? `${lossScreen.lostStreak ? lossScreen.lostStreak + '/5 streak gone. ' : ''}${lossScreen.reason} Complete 5 tasks a day to keep it.` : `You missed your deadline. ${lossScreen.lostStreak ? lossScreen.lostStreak + '-day streak gone. ' : ''}${lossScreen.penalty} pts.`" @close="dismissLoss" />

      <DramaOverlay v-if="bossVictory" variant="victory" title="Challenge cleared" button="Claim victory"
                    :subtitle="`${bossVictory.title} is done. +${BOSS_BONUS} pts — your day can count now.`" @close="bossVictory = null" />

      <DramaOverlay v-if="levelUp" variant="levelup" :title="`Level ${levelUp.level}`" button="Let's go"
                    :subtitle="`${levelUp.xp} XP · ${levelUp.toNext} XP to level ${levelUp.level + 1}`" @close="levelUp = null" />
      <DramaOverlay v-if="rewardScreen && !levelUp" variant="reward" :title="`${rewardScreen.days}-day streak!`" button="Nice"
                    :subtitle="`Reward unlocked: ${rewardScreen.label}`" @close="rewardScreen = null" />



      <WorkoutModal v-if="showWorkoutModal" :preferences="workoutPreferences" @close="closeWorkoutModal" @generate="generateWorkoutRoutine" />

      <PointsCelebration v-if="celebration" :key="celebration.id" :item="celebration" @close="nextCelebration" />
      <CelebrationOverlay v-if="showFullScreenAnimation" :streak="streak" @close="closeFullScreenAnimation" />


      <StartConfirmSheet v-if="startConfirm" :title="startConfirm.title" v-model:minutes="startConfirm.minutes" v-model:dont-ask="startConfirm.dontAsk"
          @start="finishStartConfirm(true)" @skip="finishStartConfirm(false)" @close="closeStartConfirm" />
      <TimerModal v-if="showTimerModal" v-model:hours="selectedTimerHours" v-model:minutes="selectedTimerMinutes" @close="showTimerModal = false" @start="startTimer" />


      <WontDoModal v-if="wontDoModalOpen" v-model:reason="wontDoReason" :strict="strictOn" @cancel="wontDoModalOpen = false" @confirm="markTaskAsWontDo" />


      <TransferModal v-if="transferModalOpen" v-model:day="selectedTransferDay" :days="tabDays" :selected-day-index="selectedDayIndex" @close="closeTransferModal" @transfer="transferTask()" />


      <AddTaskModal v-if="modalOpen" :new-task="newTask" v-model:repeat-mode="repeatMode" v-model:show-advanced="showAdvanced"
                    :days="days" :selected-day-routine="selectedDayRoutine" :error="error" :cap-warning="capWarning" :limit-hit="limitHit"
                    :parse-entry="parseTypedEntry" @close="closeModal" @submit="addNewTask" @add-anyway="addAnyway" @upgrade="goUpgradeForLimit" />


      <YouTubeModal v-if="youtubeModalOpen" v-model:url="youtubeInput" @close="closeYouTubeModal" @save="saveYouTubeLink" />


      <TaskDetailModal v-if="taskDetailModalOpen" :task="taskDetail" :active-labels="activeLabels"
                       @close="closeTaskDetailModal" @preview="showImagePreview = true"
                       @remove-attachment="removeTaskAttachment" @toggle-label="toggleLabelHighlight"
                       @upload="uploadFromDetail" @video="videoFromDetail"
                       :schedule="detailSchedule" :day-date="selectedDayDate" :sched-error="schedEditError" @save-schedule="saveTaskSchedule"
                       :task-apps="detailTaskApps" @pick-apps="pickTaskAppsFromDetail" />


      <ImagePreview v-if="showImagePreview" :src="taskDetail.imageURL" @close="showImagePreview = false" />


      <ReminderModal v-if="isModalOpen" :reminder="reminder" :task-title="selectedTaskTitle" :error="reminderError" @close="closeModal" @submit="handleAddReminder" />


      <AssistantSheet v-if="askOpen" :executor="assistantExecutor" :listen-on-open="assistantListen" @close="askOpen = false" />
      <LockGuideSheet v-bind="lockGuide" @pick="lockGuidePick" @close="lockGuideClose" />
      <VoiceModal v-if="voiceOpen" :transcript="liveTranscript" :supported="voiceSupported" :capability="voiceCap" :error="voiceError" :hint="voiceHint" :added="voiceAdded" :items="voiceItems" :busy="voiceBusy" :source="voiceSource" @undo="undoVoiceTask" @cancel="cancelVoiceInput" @finish="finishVoiceInput" @confirm="confirmVoiceItems" @relisten="relistenVoice" />
      <div v-if="repeatToast" :key="repeatToast.id" class="repeat-toast" :class="{ 'repeat-toast--err': repeatToast.error }" :role="repeatToast.error ? 'alert' : 'status'" data-test="repeat-toast">🔁 {{ repeatToast.text }} <button v-if="repeatToast.undo" type="button" data-test="repeat-undo" @click="() => { const u = repeatToast.undo; repeatToast = null; u(); }">Undo</button></div>
      <div v-if="noteToast" :key="'n' + noteToast.id" class="repeat-toast" :class="{ 'repeat-toast--err': noteToast.error }" :role="noteToast.error ? 'alert' : 'status'" data-test="note-toast">{{ noteToast.text }}<template v-if="noteToast.actions"> <button v-for="a in noteToast.actions" :key="a.id" type="button" :data-test="'roll-' + a.id" @click="() => { const f = a.run; noteToast = null; f(); }">{{ a.label }}</button></template></div>
      <div v-if="!voiceOpen && voiceAdded.some((e) => e.undoUntil > nowTick)" class="voice-toasts" role="status">
        <div v-for="e in voiceAdded.filter((x) => x.undoUntil > nowTick)" :key="e.id" class="voice-toast">🎙 Added “{{ e.title }}” <button type="button" @click="undoVoiceTask(e)">Undo</button></div>
      </div>


      <!-- ─── Task List ─── -->
      <section v-if="canViewSelectedDayTasks" id="home-tasks"
               class="task-section">
        <p v-if="dayLoadError" class="day-load-error" data-test="day-load-error" role="alert">{{ dayLoadError }}</p>
        <GamePlanRow v-if="isViewingToday && (gpOn || gpVault)" :coach="gpOn" :text="gpText" :phase="gpPhase.phase" :review="gpReview"
                     :locked="hardLocked || gpGate" :gate="gpGate" :friend="(gp.friend && gp.friend.name) || ''" :friend-on="gp.friendUnlock" :unlock="gpUnlock" :penalty="gpPenaltyToday" :after-close="gpEarned.afterClose"
                     :break-bank="gpBank" :break-min="gpBreakStatus.min || 10" :gift="gpGift" :history="gpHistory" :break-on="gpPhase.phase === 'break'" :screen-ready="strictReadyMin" :ready="gpReady" :vault="gpVault" :points-goal="dayRequiredPts || 0"
                     @review="gpApplyReview" @ask="gpAsk" @share="gpShare" @take-break="gpTakeBreak" @end-break="gpEndBreak" @claim-screen="claimScreenTime" @vault-start="vaultStart" @vault-stop="vaultStop" @vault-sync="syncVault" @vault-report-reload="reloadSentReport" :report-text="vaultReportText" @vault-report-save="saveVaultReportText" @vault-name-apps="nameVaultApps" />
        <EmptyState v-if="dayTasks.length === 0" :show-add="true" :show-templates="isViewingToday && !!userId" :day-label="isViewingToday ? '' : formatScheduledDate(viewTabDate, todayStr)" :scheduled="isViewingToday ? 0 : (scheduledCounts[viewTabDate] || 0)" @add="onAddClick" @templates="openTemplates" />


        <div v-else class="task-list-wrap">
          <TaskListHeader :label="isViewingToday ? 'Today' : FULL_DAY_NAMES[selectedDayIndex]" :is-today="isViewingToday" :completed="completedTaskCount" :total="bucketDayTasks.length"
                          :sound-enabled="soundEnabled" :boss-voice-on="!voMuted" :assistant-live="askOpen" :show-completed="showCompleted" v-model:prefs="viewPrefs" :bucket="activeTaskCategory" @update:bucket="onTaskBucket" @toggle-sound="toggleSound" @toggle-boss-voice="setVoMuted(!voMuted)" @open-assistant="openAssistant" @toggle-completed="showCompleted = !showCompleted" @show-tips="replayTips"
                          :day-tools="isViewingToday && !!userId" @plan-day="openPlanDay" @templates="openTemplates" />
          <RoutineStrip v-if="isViewingToday && routineItems.length" :items="routineItems" :week="routineWeekStats" @toggle="toggleRoutineTask" />



          <TimeBlockSchedule v-if="showSchedule" :schedule="schedule" />


          <p v-if="bucketDayTasks.length === 0" class="filter-empty">No {{ activeTaskCategory === 'work' ? 'Work' : 'Personal' }} tasks yet.</p>
          <p v-else-if="viewPrefs.filter !== 'all' && isViewingToday && visibleTaskCount === 0" class="filter-empty">No tasks match this filter.</p>

          <div v-if="rollover && isViewingToday" class="rollover-banner" data-test="rollover-banner" role="status">
            <button type="button" class="rollover-banner__body" @click="highlightRollover">🌅 {{ rollover.message }}</button>
            <button type="button" class="rollover-banner__x" aria-label="Dismiss" data-test="rollover-dismiss" @click="dismissRollover">×</button>
          </div>
          <TaskSections ref="taskSectionsRef" :tasks="displayTasks.filter((t) => !t.completed || !isViewingToday)" :key-of="taskKey" :reorderable="reorderable"
                        @drop="onSectionDrop" @drag-start="onDragStart" @drag-end="onSectionDragEnd" v-slot="{ task, section }">
              <TaskCard :section="section" @move-section="moveTaskToSection(task, $event)"
                  :data-reorder-key="taskKey(task)"
                  :task="task" :up-next="isViewingToday && !task.completed && taskKey(task) === upNextKey" :drag-disabled="!reorderable" :index="realIndex(task)" :is-today-tab="isViewingToday" :expanded="expandedKey === taskKey(task)"
                  :active-labels="activeLabels" :now="nowTick" :show-notification="showNotification" :transfer-notification="transferNotification"
                  @toggle-expand="toggleExpanded(task)" @toggle-complete="toggleTaskCompletion(realIndex(task))" @alarm="toggleTaskAlarm(task)" @open-detail="openTaskDetailModal(task)"
                  @set-boss="setBoss(realIndex(task), task)" @toggle-important="toggleTaskImportance(realIndex(task))" :day-locked="selectedDayLocked" :highlight="rolledKeys.includes(taskKey(task))" :all-occurrences="seriesKey === taskKey(task)"
                  @edit="toggleExpanded(task)" @series="seriesKey = $event ? taskKey(task) : null"
                  @patch="editTask(realIndex(task), task, $event)" @subtask-patch="onSubtaskPatch(realIndex(task), task, $event)"
                  @toggle-label="toggleLabelHighlight" @open-reminder="openModal('calendar', realIndex(task), task.title)" @transfer="openTransferModal(realIndex(task))"
                  @video="openYouTubeModal(realIndex(task))" @upload="handleUpload($event, realIndex(task))" @timer="openTaskTimerModal(realIndex(task))" @end-focus="endFocusEarly(realIndex(task))"
                  @wont-do="openWontDoModal(realIndex(task))" @delete="deleteTask(realIndex(task))" @breakdown="openBreakdown(task)" @pomodoro="startPomodoro(realIndex(task))" @schedule="scheduleExistingTask(realIndex(task), task, $event)" @set-repeat="setTaskRepeat(task, $event)" :repeat-info="repeatStateOf(task)" @toggle-repeat="toggleTaskRepeat(task)"
                  :can-skip="isViewingToday && !selectedDayLocked && canSkipToday(task, scheduledList)" @skip-today="skipTaskToday(task)"
              />
          </TaskSections>

          <button v-if="coverage.hidden > 0" type="button" class="more-hidden" data-test="more-hidden" :aria-label="`${coverage.label}${coverage.why ? ` (${coverage.why})` : ''}`" @click="revealHidden">
            {{ coverage.label }}<span v-if="coverage.why" class="more-hidden__why"> · {{ coverage.why }}</span>
          </button>
          <div v-if="isViewingToday && completedTaskCount > 0" class="done-section">
            <button type="button" class="done-toggle" :aria-expanded="showCompleted ? 'true' : 'false'" @click="showCompleted = !showCompleted">
              <i class="fas" :class="showCompleted ? 'fa-chevron-down' : 'fa-chevron-right'" aria-hidden="true"></i>
              <span>Completed today ({{ completedTaskCount }})</span>
              <i class="fas done-eye" :class="showCompleted ? 'fa-eye' : 'fa-eye-slash'" aria-hidden="true"></i>
            </button>
            <div v-if="showCompleted" class="tasks-list tasks-list--done">
              <TaskCard v-for="task in displayTasks.filter((t) => t.completed)" :key="rkey(task)"
                  :task="task" :drag-disabled="true" :index="realIndex(task)" :is-today-tab="true" :expanded="expandedKey === taskKey(task)"
                  :active-labels="activeLabels" :now="nowTick"
                  @toggle-expand="toggleExpanded(task)" @toggle-complete="toggleTaskCompletion(realIndex(task))" @alarm="toggleTaskAlarm(task)" @open-detail="openTaskDetailModal(task)"
                  @set-boss="setBoss(realIndex(task), task)" @toggle-important="toggleTaskImportance(realIndex(task))" :day-locked="selectedDayLocked" :highlight="rolledKeys.includes(taskKey(task))" :all-occurrences="seriesKey === taskKey(task)"
                  @edit="toggleExpanded(task)" @series="seriesKey = $event ? taskKey(task) : null"
                  @patch="editTask(realIndex(task), task, $event)" @subtask-patch="onSubtaskPatch(realIndex(task), task, $event)"
                  @toggle-label="toggleLabelHighlight" @open-reminder="openModal('calendar', realIndex(task), task.title)" @transfer="openTransferModal(realIndex(task))"
                  @video="openYouTubeModal(realIndex(task))" @upload="handleUpload($event, realIndex(task))" @timer="openTaskTimerModal(realIndex(task))"
                  @wont-do="openWontDoModal(realIndex(task))" @delete="deleteTask(realIndex(task))" @breakdown="openBreakdown(task)" @pomodoro="startPomodoro(realIndex(task))" @schedule="scheduleExistingTask(realIndex(task), task, $event)" @set-repeat="setTaskRepeat(task, $event)" :repeat-info="repeatStateOf(task)" @toggle-repeat="toggleTaskRepeat(task)" />
            </div>
          </div>

          <IdleState v-if="bucketDayTasks.length > 0 && bucketDayTasks.every(task => task.completed) && !showCompleted" :wrapped="!!daySession.ended" :count="bucketDayTasks.length" />


          <WontDoList v-if="wontDoTasks.length > 0 && !selectedDayRoutine?.every(task => task.completed)" :tasks="wontDoTasks" @undo="undoWontDo" />

        </div>
      </section>
      <StartDayPrompt v-else-if="isViewingToday" :done="!!daySession.ended" :ended-at="daySession.endedAtText" @start="startDay"><template #checkin><CheckinRow :value="checkin" @pick="saveCheckin" /></template></StartDayPrompt>

      <TeamBossHome v-if="userId" :uid="userId" />

      <TimeStatsBar v-if="isViewingToday" :stats="timeStats" :ended="!!daySession.ended" :suggest="suggestShutdown && !shutdownDismissed" @wrap-up="openShutdown" />

      <ScheduledList v-if="userId" :tasks="isViewingToday ? futureScheduled : futureScheduled.filter((e) => e.scheduledDate === viewTabDate)" :start-open="!isViewingToday && futureScheduled.some((e) => e.scheduledDate === viewTabDate)" :today-str="todayStr" :error="scheduledError" @edit="editScheduledEntry"
                     @move-today="moveScheduledToToday" @update="updateScheduledDate" @delete="deleteScheduled" />

      <ClingAdBanner :slot="1" />
      <FabButtons :show-add="false" :user-id="userId" :listening="listening" :show-voice="!voiceBlocked || nativeVoiceIn" :assistant-live="askOpen" @add="onAddClick" @voice="startVoiceInput" @assistant="openAssistant" @sergeant="onSergeant" @menu-open="coachSignal('menu-open')" :locked="hardLocked" />
      <CoachSpotlight :step="coachStep" @skip="coachEnd" @skip-all="coachSkipAll" @tap="coachSignal('tap')" />
      <BreakdownSheet v-if="bd.open" :title="bd.task?.title || ''" :steps="bd.steps" :loading="bd.loading" :error="bd.error" @close="closeBreakdown" @retry="runBreakdown" @confirm="confirmBreakdown" />
      <HolidayModal v-if="holidayOpen" :today="localDateStr()" @close="holidayOpen = false" @save="saveDaysOff" />

    </div>
  </div>
</template>

<script setup>
import { addSubtask, subtasksOf, toggleSubtask } from '@/utils/subtasks';
import { parseAsk } from '@/utils/assistantFab';
import TeamBossHome from '@/components/team/TeamBossHome.vue';
import PlanDaySheet from '@/components/home/PlanDaySheet.vue';
import DayTemplatesSheet from '@/components/home/DayTemplatesSheet.vue';
import { useDayTemplates } from '@/composables/useDayTemplates';
import { planChanges } from '@/utils/dayPlan';
import { makeTemplate, applyTemplate, applySummary } from '@/utils/dayTemplates';
import { listCoverage, uniqueRenderKeys } from '@/utils/listCoverage';
import { registerIntentHandler, runIntentDrain } from '@/native/intentDrain';
import { intentCreateArgs, intentOutcome, bumpTries as bumpIntentTries, outOfTries as intentOutOfTries, readBuffer as readIntentBuffer, writeBuffer as writeIntentBuffer } from '@/utils/intentQueue';
import { weekStats, searchTasks, suggestNext, snoozeTo } from '@/utils/assistantExtras';
import { rollNext, rollLine, keyOf as rollKey } from '@/utils/rollNext';
import { ref, onMounted, onBeforeUnmount, computed, watch, reactive, nextTick } from 'vue';
import { useSounds } from '@/composables/useSounds';
import { patchStoredTask, loadDayTasks, commitDayTasks } from '@/composables/useDayPersistence';
import { activeFromForDay, isHiddenOnDate, seriesDays, withoutSeries } from '@/utils/repeat';
import { useTaskViewPrefs } from '@/composables/useTaskViewPrefs';
import { activeTaskCategory, loadTaskCategory, setActiveTaskCategory } from '@/composables/useTaskCategory';
import { filterByBucket, labelsForBucket } from '@/utils/taskBucket';
import { viewTasks, canReorder, applyManualOrder, normalizePrefs, visibleCount, shouldHandleShortcut } from '@/utils/taskView';
import { ACTIVE_CAP, taskKey, activeCount, loadSummary, buildSchedule } from '@/utils/taskPlanning';
import { localYMD, localYMDOffset, isStaleCompletion, pruneStaleDay, rememberCompleted } from '@/utils/localDate';
import { clearExpiredTimers, timersChanged, withoutTask, markTaskRemoved, visibleTasks, taskStillVisible, deleteFailureMessage, writeFailureMessage, appendTask, patchTimerOnList, dayReadFailure, tasksFromSnapshot } from '@/utils/dayList';
import { getTodayId, formatSessionTime, getCurrentDate, formatTime, isToday } from '@/utils/dateTime';
import { badges } from '@/utils/gamification';
import { recordMonthlyToggle, awardFinishedMonth } from '@/composables/useMonthlyStats';
import { loadDisciplineSettings, settleDeadlines, storedDayQualifies, creditDay, clearLossPending, loadDisciplineState, setBossForDay, setBossCleared, tryFreeze, logDiscipline, patchDisciplineState } from '@/composables/useDiscipline';
import { levelFor, rewardsFor } from '@/utils/rewards';
import { defaultSettings as defaultDiscipline, warningFor, isPastDeadline, streakGate, deadlineAt, BOSS_BONUS } from '@/utils/discipline';
import DramaOverlay from '@/components/discipline/DramaOverlay.vue';
import BossPanel from '@/components/discipline/BossPanel.vue';
import { bossMessage, validReason, carryTask, canAddTask, watchingBlockers, isIdle, verdict as dayVerdict, line as bossLine, IDLE_MINUTES } from '@/utils/strictBoss';
import MorningReport from '@/components/home/MorningReport.vue';
import TaskSections from '@/components/home/TaskSections.vue';
import { sectionOf, sectionFromTime, sectionForCreate, isSection, mergeOrder } from '@/utils/taskSections';
import BackgroundLayer from '@/components/background/BackgroundLayer.vue';
import FocusMode from '@/components/home/FocusMode.vue';
import { readFocusMode, writeFocusModeCache, saveFocusMode, focusModeFromDoc, subscribeFocusMode } from '@/utils/focusModePref';
import { FOCUS_TIMER_KEY, readFocusTimer, writeFocusTimer, clearFocusTimer, closeFocusScreen, recordFromTask, restoreFocusScreen, taskFromRecord, mergeSavedTimer, sameTimerTask, pickTimerRecord, resumeSavedPlay } from '@/utils/focusTimerStore';
import { saveUserFields } from '@/utils/userDoc';
import HeroAmbience from '@/components/background/HeroAmbience.vue';
import { effectiveAnim } from '@/utils/heroAmbience';
import BackgroundPanel from '@/components/background/BackgroundPanel.vue';
import BreakPill from '@/components/home/BreakPill.vue';
import * as BI from '@/utils/breakIndicator';
import { useBackground } from '@/composables/useBackground';
import { buildRecap, reportDue, prevDay } from '@/utils/dailyReport';
import { monthKey, prevMonthKey } from '@/utils/ranking';
import { recheckDay, todayDoneKeys, recheckChanges } from '@/utils/streak';
import { applyTaskToggle, evaluateStreak, localDateStr, dayDiff, ALLOWED_GAP_DAYS, DAILY_STREAK_MIN, capStreak, lostReason, applyFreezes } from '@/utils/streak';
import { pickTimerIntent } from '@/utils/siriIntents';
import { askAi } from '@/composables/useAi';
import { ensureAiConsent, hasAiConsent } from '@/composables/useAiConsent';
import { useRouter as _useRouter, onBeforeRouteLeave } from 'vue-router';
import { requirePro, loadUserDoc, rcProActive, proNow, gatePro } from '@/composables/usePro';
import { isPro as isProUser } from '@/utils/pro';
import { checkDailyLimit } from '@/utils/taskLimits';
import { defaultTransferDay, transferFits, MAX_TASKS_PER_DAY, moveKey, transferFailure, atomicMove, movedTask } from '@/utils/transfer';
import { canUse } from '@/utils/pro';
const _proRouter = _useRouter();
// Daily task limit: free 5/day. Pro has none. Voice Review uses this same gate (addNewTask).
const limitHit = ref(null); // { limit, count, pro, day } when the last add was blocked
const goUpgradeForLimit = () => { if (rcProActive(auth.currentUser?.uid)) return; modalOpen.value = false; _proRouter.push({ path: '/paywall', query: { feature: 'taskLimit', from: '/home' } }); };
// Limit data is prefetched when the add modal opens so Save does not wait on 8 Firestore reads.
let gateCache = null; // { at, pro, lists, extra: [] }
const pendingAdds = new Map(); // taskKey -> task added in this session (a refetch started before the write landed would miss it; counting dedupes by key)
const fetchGateData = async () => {
  const [ud, ...snaps] = await Promise.all([loadUserDoc(), ...days.map((d) => getDoc(doc(db, 'weeklyRoutines', `${userId.value}_${d.day}`)))]);
  gateCache = { at: Date.now(), pro: isProUser(ud) || rcProActive(auth.currentUser && auth.currentUser.uid), lists: snaps.map((x) => (x.exists() ? x.data().tasks || [] : [])), extra: [] };
  return gateCache;
};
let gatePrefetch = null;
// Optimistic writes still in flight: warn before a reload/close would drop them.
let pendingWrites = 0;
const trackWrite = (pr) => { pendingWrites++; return Promise.resolve(pr).finally(() => { pendingWrites--; }); };
const beforeUnloadGuard = (e) => { if (pendingWrites > 0) { e.preventDefault(); e.returnValue = ''; } };
window.addEventListener('beforeunload', beforeUnloadGuard);
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnloadGuard));
const prefetchGate = () => { if (userId.value) gatePrefetch = fetchGateData().catch(() => null); };
const dailyLimitGate = async (dayKey) => {
  let g = gatePrefetch ? await gatePrefetch : null;
  if (!g || Date.now() - g.at > 60000) g = await fetchGateData();
  const res = checkDailyLimit(g.pro, dayKey, [...g.lists, g.extra, [...pendingAdds.values()]], scheduledList.value || []);
  limitHit.value = res.ok ? null : { ...res, pro: g.pro, day: dayKey };
  return res.ok;
};
// Read-modify-write of a weeklyRoutines day doc inside a transaction (no lost updates when two writes overlap).
const mutateDay = (dayName, fn) => runTransaction(db, async (tx) => {
  const ref_ = doc(db, 'weeklyRoutines', `${userId.value}_${dayName}`);
  const snap = await tx.get(ref_);
  const next = dropUndefined(fn(snap.exists() ? [...(snap.data().tasks || [])] : []));
  tx.set(ref_, { tasks: Array.isArray(next) ? next : [], updatedAt: serverTimestamp() }, { merge: true });
  return Array.isArray(next) ? next : [];
});
const strictAllowed = ref(true); // false for free users once ENFORCE_PAYWALL is on
loadUserDoc().then((d) => { strictAllowed.value = canUse(d, 'strictBoss'); }).catch(() => {});
import { scheduleLocal, scheduleTimerDone, scheduleReminder, cancelLocal, timerKey, cancelTaskNotifications, taskKeyOf, notifId } from '@/utils/localNotify';
import { reminderCheck } from '@/utils/taskReminder';
import { scheduleNotification, sendNotificationToPlayer, linkPushUser } from '@/composables/useNotifications';
import { speak } from '@/composables/useSpeech';
import { completionPercentage, computeTimeStats, daysLeftInYearFrom, heroTitleFor } from '@/utils/dayStats';
import { shouldAutoComplete, resetSubtasks } from '@/utils/subtasks';
import { audioRestored } from '@/utils/audioSession';
import { deferredDateFor, buildScheduledEntry, buildRecurringTemplate, isTaskVisibleOn, futureOf, dueOf, countsByDate, withWeekDates, tabDateFor, isStaleOnTab, formatScheduledDate, isValidDate, rescheduleEntry } from '@/utils/scheduling';
import { mutateScheduled, materializeDueForToday } from '@/composables/useScheduledTasks';
import { blankSchedule, validateSchedule, scheduleOfTask, applyTaskSchedule, deleteTaskScope, deleteEntry, editEntry } from '@/utils/schedEdit';
import { syncScheduledNotifications } from '@/composables/useSchedNotifications';
import { repeatState, patternOf, onSchedule, offSchedule, toastFor, legacyRepeating, legacyPattern } from '@/utils/repeatToggle';
import { dropUndefined } from '@/utils/firestoreSafe';
import { lightHaptic, warnHaptic } from '@/composables/useTaskMotion';
import StartConfirmSheet from '@/components/home/StartConfirmSheet.vue';
import { confirmStartOn, setConfirmStart, confirmLine, speakConfirm, stopConfirm, overridePatch } from '@/utils/startConfirm';
import ScheduledList from '@/components/home/ScheduledList.vue';
import EmptyState from '@/components/home/EmptyState.vue';
import StartDayPrompt from '@/components/home/StartDayPrompt.vue';
import CheckinRow from '@/components/home/CheckinRow.vue';
import { checkinPatch, checkinPath, cleanCheckin } from '@/utils/checkin';
import TaskListHeader from '@/components/home/TaskListHeader.vue';
import RoutineStrip from '@/components/home/RoutineStrip.vue';
import GamePlanRow from '@/components/home/GamePlanRow.vue';
import * as GP from '@/utils/gamePlan';
import core from '../../netlify/functions/lib/eightHourCore.js';
import * as SP from '@/utils/sessionPoints';
import { applyTaken, holdLockAction, alertTier, recapAt } from '@/utils/breakUnlock';
import { fnUrl } from '@/config/api';
import { markRoutineDone, skipRoutineToday, canSkipToday, routineToday, routineWeek } from '@/utils/routine';
import FabButtons from '@/components/home/FabButtons.vue';
import CoachSpotlight from '@/components/onboarding/CoachSpotlight.vue';
import { replanMoves, replanLine, behindMinutes, nextLine, criticalLine } from '@/utils/sergeantMenu';
import { loadCoach, saveCoach, lessonFor, markDone, stepMatches } from '@/utils/coachLessons';
import IdleState from '@/components/home/IdleState.vue';
import WontDoList from '@/components/home/WontDoList.vue';
import LoadSummary from '@/components/home/LoadSummary.vue';
import TaskCard from '@/components/home/TaskCard.vue';
import { safeEditPatch, cleanEstimate, timerStarted, retimePatch, seriesPatch } from '@/utils/taskEdit';
import { pendingRollover, loadSeen, markSeen, rolloverNotifBody } from '@/utils/rollover';
import TimeBlockSchedule from '@/components/home/TimeBlockSchedule.vue';
import AddTaskModal from '@/components/home/AddTaskModal.vue';
import CelebrationOverlay from '@/components/home/CelebrationOverlay.vue';
import DayTabs from '@/components/home/DayTabs.vue';
import ImagePreview from '@/components/home/ImagePreview.vue';
import ProgressBar from '@/components/home/ProgressBar.vue';
import { sfx } from '@/utils/sfx';
import EightHourCard from '@/components/home/EightHourCard.vue';
import WakeAlarmPrompt from '@/components/home/WakeAlarmPrompt.vue';
import { lockIn, loadLockIn, skipLockInToday } from '@/utils/lockIn';
import { wakeLockPlan, shouldReconcileWake } from '@/utils/wakeLock';
import { homeDay } from '@/utils/homeDay';
import DayStartPrompt from '@/components/eighthour/DayStartPrompt.vue';
import SessionEndPrompt from '@/components/home/SessionEndPrompt.vue';
import { endPrompt } from '@/utils/sessionFlow';
import { sessionApps } from '@/utils/sessionApps';
import { turnOffBlocked, TURN_OFF_BLOCKED_MSG } from '@/utils/appLockDebt';
import { vaultView, startPlan, stopWindows, unlockCelebration, freshUnlocks, vaultTimerPlan, vaultSessionReset, releaseUntilMs } from '@/utils/pointsVault';
import { decideShield, endedGoalMet } from '@/utils/sessionShield';
import { releaseKeyOf, readRelease, writeRelease, releasedFor } from '@/utils/sessionRelease';
import { adoptSentReport, replaceSnapshot, readSnapshot, writeSnapshot, reportFromRecord, SENT_REPORT_ROWS, sentReport, formatOwnerReport, parseOwnerReport, applyOwnerReport } from '@/utils/usageSnapshot';
import { prepareVaultApps } from '@/utils/vaultNames';
import robotPng from '@/assets/assistant-robot@2x.png';
import PointsCelebration from '@/components/home/PointsCelebration.vue';
import { sessionGoal, doneAtMs, overtimeStamp, overtimeInfo, overtimePoints } from '@/utils/sessionGoal';
import { dayAward, sessionAward, cardAward } from '@/utils/pointsAward';
import { durationMs as ringDurationMs, overtimeMs as ringOvertimeMs, elapsedMs as ringElapsedMs } from '@/utils/timerRing';
import { topicKey, recordActual, setEstimateHistory, estimateHistory } from '@/utils/personalEstimate';
import { useEightHour, clearDebtLocal, syncAfterAuth, setDayLengthHours, loadDayLengthHours, promptSeenFor, markPromptSeen } from '@/composables/useEightHour';
import { autoOpenDayPrompt, closeDayPrompt } from '@/utils/dayPrompt';
import { countableIndexes, taskRange, hoursLabel, hoursWord, validSessionHours } from '@/utils/eightHour';
import { estimateFor, chipValues, withAiEstimate } from '@/utils/taskEstimate';
import { requestAiEstimate } from '@/utils/aiEstimate';
import { isDayLocked, completionKeepsInPlace, isLockError, assertTasksChangeAllowed, isShutdown, shutMessage, canPlanDay, shutDayName } from '@/utils/eightHourLock';
import { planTomorrowDay as planTomorrowDayName } from '@/utils/eightHourLock';
import ReminderModal from '@/components/home/ReminderModal.vue';
import ShutdownPrompt from '@/components/home/ShutdownPrompt.vue';
import TaskDetailModal from '@/components/home/TaskDetailModal.vue';
import TimeStatsBar from '@/components/home/TimeStatsBar.vue';
import TimerModal from '@/components/home/TimerModal.vue';
import { startPomoPatch, nextPomoPatch, isPomo, POMO } from '@/utils/pomodoro';
import TransferModal from '@/components/home/TransferModal.vue';
import HolidayModal from '@/components/home/HolidayModal.vue';
import BreakdownSheet from '@/components/home/BreakdownSheet.vue';
import { scoreSteps, appendSteps, breakdownError, findTaskIndex } from '@/utils/breakdown';
import { clingAlarm, alarmPluginAvailable } from '@/native/clingAlarm';
import { ALARM_SOUND, SNOOZE_MINUTES } from '@/utils/wakeAlarm';
import { shouldAutoReplan, isOffDay, offLine, offRange, alarmAtFor, alarmLine, unlockAccepted, UNLOCK_WORD } from '@/utils/planPhase2';
import VoiceModal from '@/components/home/VoiceModal.vue';
import AssistantSheet from '@/components/home/AssistantSheet.vue';
import { createAssistantExecutor } from '@/utils/assistantExecutor';
import { validateCall } from '@/utils/assistantTools';
import { clampPoints as _clampPts, clampComplexity as _clampCx } from '@/utils/assistantTools';
import { loadAssistant, assistantSession, saveAssistant } from '@/utils/assistantSession';
import { voMuted, setVoMuted, speakLive } from '@/composables/useVoiceover';
import { reactionLine, shouldRoast, checkinMarks, checkinLine, dueMark, overbooked, rollCandidates, tomorrowStr } from '@/utils/bossCoach';
import { loadHabits, saveHabits, addHabit, logHabit, habitSummary } from '@/utils/habits';
import { autoSchedule } from '@/utils/autoSchedule';
import { clingLock, clingNative, lockAvailable, nativeAvailable } from '@/native/clingNative';
import { maybeAskTracking } from '@/utils/tracking';
import { planLock, resumePending, untilFor, fmtDuration, joinNames, withTimeout, describeUnlock, describeLock } from '@/utils/appLockNames';
import { planTaskUnlock } from '@/utils/taskAppUnlock';
import LockGuideSheet from '@/components/home/LockGuideSheet.vue';
import { normBossMode, emergencyAllowed, goalFor, strictShield, wakeAutoOn, dayEndNote, moodReply, checklistMayRelock, readSessionGate, beginSessionGate, healSessionGate, sessionUnlock, sessionId } from '@/utils/strictDay';
import { LOCK_PREF, PENALTY_KEY, EMERGENCY_PENALTY, busyToDay, mergePenalties, lastPenaltyDay } from '@/utils/appLock';
import { requiredPoints, sessionTargetOf, displayedSessionGoal } from '@/utils/dayTarget';
const askOpen = ref(false); // Assistant sheet (✨ next to the bell, and the bubble in the task list header)
const assistantListen = ref(false);
const agentAdd = ref(false); // true while the assistant adds tasks: over-limit returns an error to the model instead of opening the paywall
import { ugcHidden, voiceInputBlocked, isNativeIOS } from '@/utils/platform';
import { splitSpokenTasks, voiceCapability, UNDO_MS } from '@/utils/voiceSplit';
import { interpretSpeech } from '@/utils/voiceInterpret';
import { extrasFromForm } from '@/utils/taskExtras';
import { parseEntry } from '@/utils/nlEntry';
import { capBlockMessage } from '@/utils/taskCap';
import { saveReminder } from '@/utils/reminders';
import { startNativeSpeech, nativeSpeechAvailable } from '@/composables/useNativeSpeech';
import WontDoModal from '@/components/home/WontDoModal.vue';
import WorkoutModal from '@/components/home/WorkoutModal.vue';
import YouTubeModal from '@/components/home/YouTubeModal.vue';
import { auth } from '@/firebaseConfig'; // Assuming you have Firebase authentication configured
import { onAuthStateChanged } from 'firebase/auth';
import { upload as uploadStoredFile, remove as removeStoredFile } from '@/services/fileStorage';
import { inferContentType, IMAGE_TYPES, DOC_TYPES } from '@/services/storagePaths';
import data from '@/data.json';
import {db} from '@/firebaseConfig'; // Assuming you have imported the Firebase setup file and exported the db instance
import { doc, setDoc, serverTimestamp, getDoc, updateDoc, getFirestore, runTransaction, onSnapshot, arrayUnion } from 'firebase/firestore';
const modalOpen = ref(false);
import { widgetTaskId } from '@/utils/widgetSnapshot';
import ClingAdBanner from '@/components/ads/ClingAdBanner.vue';
import { noteTaskCreated } from '@/utils/clingAds';
import { readAutoFocus, readList, writeList, AUTO_FIRED_KEY, FILTER_APPLIED_KEY, dueAutoFocus, nextFocusIndex, reduceFilterEvents, lockedFocus, lockMessage as focusLockMessage, endEarlyPatch, taskMinutes } from '@/utils/focusAutoStart';
import { reconcileFocusActions, pausePatch, resumePatch, focusActivityState, focusContentSig } from '@/utils/focusActions';

const currentTime = ref([]);
const showAdvanced = ref(false)

// Define function to format time

const transferModalOpen = ref(false);
const selectedTransferTaskIndex = ref(null);
const selectedTransferDay = ref(null);

const openTransferModal = (index) => {
  selectedTransferTaskIndex.value = index;
  // preselect a real target (the <select> otherwise looks like it shows Monday while its value is null, so Transfer did nothing)
  selectedTransferDay.value = defaultTransferDay(selectedDayIndex.value, days.length);
  transferModalOpen.value = true;
};
const selectedTimerHours = ref(0);
const selectedTimerMinutes = ref(5);

const selectedTimerTaskIndex = ref(null);
const focusScreenKey = ref('');
const focusDoneBusy = ref(false);
const focusDoneError = ref('');
const focusModeOn = ref(readFocusMode(localStorage, null)); // users/{uid}.focusMode; missing and the cache default are on
let focusModeRev = 0;
const onFocusModeEvent = (on) => { focusModeRev += 1; focusModeOn.value = !!on; writeFocusModeCache(localStorage, userId.value, focusModeOn.value); };
let stopFocusMode = () => {};
onMounted(() => { stopFocusMode = subscribeFocusMode(onFocusModeEvent); });
onBeforeUnmount(() => stopFocusMode());
const savedFocusTimer = () => readFocusTimer(localStorage);
const withSavedTimer = (tasks) => mergeSavedTimer(tasks, savedFocusTimer(), Date.now());
const backupTimer = (rec) => {
  import('@capacitor/core').then(({ Capacitor, registerPlugin }) => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Preferences')) return;
    const Prefs = registerPlugin('Preferences');
    const op = rec ? Prefs.set({ key: FOCUS_TIMER_KEY, value: JSON.stringify(rec) }) : Prefs.remove({ key: FOCUS_TIMER_KEY });
    if (op && op.catch) op.catch(() => {});
  }).catch(() => {});
};
const rememberTimer = (task, focusOpen) => {
  const rec = recordFromTask(task, { focusOpen: !!focusOpen });
  if (!rec) return;
  writeFocusTimer(localStorage, rec);
  backupTimer(rec);
};
const dismissFocusScreen = () => {
  focusScreenKey.value = '';
  backupTimer(closeFocusScreen(localStorage));
};
const stopFocusTimerRecord = () => { focusScreenKey.value = ''; clearFocusTimer(localStorage); backupTimer(null); };
// Open again after background, a WebView reload, or a cold launch. A refresh must not clear it.
const reopenFocusScreen = () => {
  nowTick.value = Date.now();
  const rec = savedFocusTimer();
  if (restoreFocusScreen(rec)) focusScreenKey.value = rec.taskKey;
};
const focusScreenTask = computed(() => {
  if (!focusScreenKey.value) return null;
  const list = selectedDayRoutine.value || [];
  const saved = savedFocusTimer();
  const live = list.find((t) => t && t.completed !== true && (taskKey(t) === focusScreenKey.value || (saved && sameTimerTask(t, saved))));
  if (live && (live.timerActive || (saved && saved.taskKey === focusScreenKey.value))) {
    if (saved && saved.taskKey === focusScreenKey.value && saved.timerEndTime) {
      return { ...live, timerActive: true, timerStartedAt: saved.timerStartedAt || live.timerStartedAt, timerEndTime: saved.timerEndTime, timerPausedAt: saved.timerPausedAt || null, timerDurationMinutes: saved.timerDurationMinutes || live.timerDurationMinutes };
    }
    if (live.timerActive) return live;
  }
  // Stay up while Done is saving, so a rejected write can show its error on this screen.
  if (focusDoneBusy.value) return list.find((t) => t && taskKey(t) === focusScreenKey.value) || null;
  // The list is still loading, or a day refresh dropped the timer. The saved end keeps the screen up, including at 00:00.
  if (saved && saved.focusOpen && saved.taskKey === focusScreenKey.value) return taskFromRecord(saved);
  return null;
});
const focusCoach = computed(() => (gpOn.value && gpPhase.value && gpPhase.value.phase === 'focus' && Number(gpPhase.value.n) > 0
  ? { n: gpPhase.value.n, of: gpPhase.value.of || 2 } : null));
const nowTick = ref(Date.now());
let focusRestoreHandle = null;
onMounted(() => {
  reopenFocusScreen();
  document.addEventListener('visibilitychange', onFocusScreenVisible);
  window.addEventListener('pageshow', reopenFocusScreen);
  window.addEventListener('cn:app-resume', reopenFocusScreen);
  import('@capacitor/app').then(({ App }) => App.addListener('resume', reopenFocusScreen)).then((h) => { focusRestoreHandle = h; }).catch(() => {});
  import('@capacitor/core').then(async ({ Capacitor, registerPlugin }) => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Preferences')) return;
    const { value } = await registerPlugin('Preferences').get({ key: FOCUS_TIMER_KEY });
    if (readFocusTimer(localStorage) || !value) return;
    const picked = pickTimerRecord(null, value);
    if (!picked) return;
    try { localStorage.setItem(FOCUS_TIMER_KEY, JSON.stringify(picked)); } catch (e) { /* ignore */ }
    selectedDayRoutine.value = withSavedTimer(selectedDayRoutine.value || []);
    reopenFocusScreen();
  }).catch(() => {});
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onFocusScreenVisible);
  window.removeEventListener('pageshow', reopenFocusScreen);
  window.removeEventListener('cn:app-resume', reopenFocusScreen);
  try { if (focusRestoreHandle && focusRestoreHandle.remove) focusRestoreHandle.remove(); } catch (e) { /* ignore */ }
});
const onFocusScreenVisible = () => { if (document.visibilityState === 'visible') reopenFocusScreen(); };

let timerInterval = null;

// Play = start the countdown immediately from the task's estimate (typed override > stored/auto estimate). No picker step.
// Pre-start confirm (utils/startConfirm.js): spoken question + small sheet (Start / Skip / adjust / Don't ask again), unless turned off.
const startConfirm = ref(null); // { index, title, minutes, base, dontAsk }
const launchTimer = async (index, mins, base = mins) => {
  selectedTimerTaskIndex.value = index;
  selectedTimerHours.value = Math.floor(mins / 60);
  selectedTimerMinutes.value = mins % 60;
  await startTimer({ override: base }); // chosen != assigned: the chosen time replaces the task's duration + deadline (overridePatch)
};
const openTaskTimerModal = async (index) => {
  const t = selectedDayRoutine.value[index]; if (!t) return;
  const mins = chipValues(t).minutes || 25;
  if (focusModeOn.value || !confirmStartOn(localStorage, userId.value)) return launchTimer(index, mins); // Focus Mode on: no confirm sheet, the timer starts on this tap
  startConfirm.value = { index, title: t.title || 'this task', minutes: mins, base: mins, dontAsk: false };
  speakConfirm(confirmLine(t.title, mins));
};
const finishStartConfirm = async (useAdjusted) => {
  const c = startConfirm.value; if (!c) return; stopConfirm(); startConfirm.value = null;
  if (c.dontAsk) setConfirmStart(localStorage, userId.value, false);
  await launchTimer(c.index, useAdjusted ? c.minutes : c.base, c.base);
};
const closeStartConfirm = () => { stopConfirm(); startConfirm.value = null; };

// B44: 🍅 in the ⋯ menu: 25/5 ×4 pomodoro on this task (phases advance in the countdown watcher; Live Activity shows "Focus 2/4").
const startPomodoro = async (index) => {
  if (!selectedDayRoutine.value[index]) return;
  selectedTimerTaskIndex.value = index; selectedTimerHours.value = 0; selectedTimerMinutes.value = POMO.work;
  await startTimer({ pomo: true });
};
// ── 8-hour day: strict lock (UI guards; the data layer and Firestore rules enforce the same) ──
const eh = useEightHour();
const lockedDayName = computed(() => (eh.running.value && eh.lock.value ? eh.lock.value.dayName : ''));
const selectedDayLocked = computed(() => !!lockedDayName.value && days[selectedDayIndex.value]?.day === lockedDayName.value);
// Lock-in does not block task management. Call sites stay so a future shield change cannot silently
// start refusing deletes, moves, or edits again. Screen Time / the vault are unchanged.
const blockIfLocked = () => false;
// 8-hour hard stop: once today's started day has ended, task actions are refused until the next wake time (data layer also guards),
// except completing tasks (toggleTaskCompletion never calls this) and planning TOMORROW's tab inside the planning window (8 PM..midnight).
const blockIfShut = (dayIdx = selectedDayIndex.value) => { if (!isShutdown() || canPlanDay(days[dayIdx]?.day)) return false; sfx('error'); alert(shutMessage()); return true; };
const lockMessage = (e) => { if (isLockError(e)) { sfx('error'); alert(e.message); return true; } return false; };
// Locked-in day (planned, countdown not started): today's list may grow past the minimum up to the overload cap for the chosen hours.
// Returns the block message when adding one more would pass the cap, otherwise null. Adding never changes plan.taskCount.
const planOverCap = () => {
  const plan = eh.plan.value; const ph = eh.phase.value;
  if (!plan || ph !== 'ready') return null;
  const countNow = countableIndexes(selectedDayRoutine.value || [], eh.phaseInfo.value.dayKey || '').length;
  return capBlockMessage(countNow, 1, taskRange(eh.dayHours.value), hoursLabel(eh.dayHours.value), hoursWord(eh.dayHours.value));
};

const saveSelectedDayTasks = async () => {
  if (!userId.value || selectedDayIndex.value === -1) return;
  if (selectedDayLocked.value) { // whole-array write on a locked day: only allowed if every locked field of every slot is unchanged
    const old = await loadDayTasks(userId.value, days[selectedDayIndex.value].day);
    assertTasksChangeAllowed(days[selectedDayIndex.value].day, old, selectedDayRoutine.value);
  }

  const dayName = days[selectedDayIndex.value].day;
  const wanted = selectedDayRoutine.value || [];
  const saved = await commitDayTasks(userId.value, dayName, () => wanted);
  selectedDayRoutine.value = withSavedTimer(visibleTasks(saved));
};


const startCountdownWatcher = () => {
  if (timerInterval) return;

  timerInterval = setInterval(async () => {
    nowTick.value = Date.now();

    for (let i = selectedDayRoutine?.value?.length - 1; i >= 0; i--) {
      const task = selectedDayRoutine.value[i];

      if (
          task.timerActive &&
          !task.timerPausedAt && // paused from the lock screen: frozen, never expires while paused
          task.status !== 'pending' && // pending tasks never auto-carry as overdue
          task.timerEndTime &&
          new Date(task.timerEndTime).getTime() <= Date.now()
      ) {
        const nextPhase = isPomo(task) ? nextPomoPatch(task, Date.now()) : null;
        if (nextPhase) { // pomodoro: focus -> break -> focus ... instead of expiring
          selectedDayRoutine.value[i] = { ...task, ...nextPhase };
          sfx('timerStart'); try { scheduleTimerDone(selectedDayRoutine.value[i]); } catch (e) { /* best-effort */ }
          await saveSelectedDayTasks().catch((e) => console.warn('pomodoro phase not saved:', e));
          continue;
        }
        // Count-up timer: reaching the set duration never stops, completes or carries the task. It keeps counting
        // (overtime, shown as +MM:SS); the one "duration reached" local notification was scheduled at play (scheduleTimerDone).
      }
    }
  }, 1000);
};
onMounted(() => {
  startCountdownWatcher();
  // ATT prompt: first Home visit after onboarding (router sends unfinished accounts to /onboarding first). iOS only, once.
  if (nativeAvailable()) maybeAskTracking({ native: clingNative, storage: window.localStorage });
});
const autoTransferTaskToTomorrow = async (index) => {
  const task = {
    rolledOverFor: getTodayId(), // rollover stamp: tomorrow shows a one-time "moved from yesterday" notice
    ...selectedDayRoutine.value[index],
    timerActive: false,
    timerStartedAt: null,
    timerEndTime: null,

    // Increase urgency
    urgency: (selectedDayRoutine.value[index].urgency || 0) + 1,

    // Optional visual flag
    overdue: true,
  };

  if (strictOn.value) Object.assign(task, carryTask(task));

  // Remove from today's list
  selectedDayRoutine.value.splice(index, 1);
  await saveSelectedDayTasks();

  // Tomorrow's day index
  const tomorrowIndex = (selectedDayIndex.value + 1) % 7;
  const tomorrowDay = days[tomorrowIndex].day;

  const tomorrowDocRef = doc(
      db,
      "weeklyRoutines",
      `${userId.value}_${tomorrowDay}`
  );

  const snap = await getDoc(tomorrowDocRef);

  let tomorrowTasks = [];

  if (snap.exists()) {
    tomorrowTasks = snap.data().tasks || [];
  }

  // Put overdue task at the top
  tomorrowTasks.unshift(task);

  await setDoc(
      tomorrowDocRef,
      {
        tasks: tomorrowTasks,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
  );

  transferNotification.value = `⏰ "${task.title}" moved to tomorrow (+1 urgency)`;
  notifyRollover([task.title]);

  setTimeout(() => {
    transferNotification.value = null;
  }, 3000);
};
const closeTransferModal = () => {
  transferModalOpen.value = false;
  selectedTransferTaskIndex.value = null;
  selectedTransferDay.value = null;
};

const transferNotification = ref(null);



const isModalOpen = ref(false);
const selectedTaskTitle = ref(""); // Stores the title of the selected task
const reminder = ref({ date: "", time: "", repeat: "" });

// Open Modal and Set Task Title


// Close Modal

const selectedTaskIndex = ref(null);
// Function to Download `.ics` File
const reminderError = ref('');
const handleAddReminder = async () => {
  const checked = reminderCheck(reminder.value, new Date());
  if (!checked.ok) { reminderError.value = checked.error; showNoteToast(checked.error, { error: true }); return; }
  const index = selectedTaskIndex.value;
  const task = index == null ? null : selectedDayRoutine.value[index];
  if (!task) { reminderError.value = 'No task selected.'; showNoteToast(reminderError.value, { error: true }); return; }
  const saved = { date: checked.date, time: checked.time, repeat: reminder.value.repeat || '' };
  try {
    if ((await editTask(index, task, { reminder: saved })) === false) {
      reminderError.value = writeFailureMessage(null, task.title, 'save the reminder for');
      showNoteToast(reminderError.value, { error: true });
      return;
    }
    const scheduled = await scheduleReminder(task, saved, `${task.title} at ${checked.time}`);
    if (!scheduled) showNoteToast('Reminder saved on the task. The phone notification was not set. Allow notifications for ClingNote and pick a future time.', { error: true });
    else showNoteToast(`Reminder set for ${checked.time}.`);
  } catch (error) {
    console.error('Error updating task with reminder:', error);
    reminderError.value = (error && error.message) || writeFailureMessage(error, task.title, 'save the reminder for');
    showNoteToast(reminderError.value, { error: true });
    return;
  }
  closeModal();
  reminder.value = { date: '', time: '', repeat: '' };
  reminderError.value = '';
};

const daySession = ref({
  started: false,
  ended: false,
  startTime: null,
  endTime: null,
  startedAtText: "",
  endedAtText: "",
});



const loadDaySession = async () => {
  if (!userId.value) return;

  const today = getTodayId();
  const userSettingsRef = doc(db, "userSettings", userId.value);

  const snap = await getDoc(userSettingsRef);

  if (!snap.exists()) return;

  const session = snap.data()?.daySessions?.[today];

  if (!session) return;

  const startDate = session.startTime?.toDate ? session.startTime.toDate() : null;
  const endDate = session.endTime?.toDate ? session.endTime.toDate() : null;

  daySession.value = {
    started: session.started || false,
    ended: session.ended || false,
    startTime: session.startTime || null,
    endTime: session.endTime || null,
    startedAtText: startDate ? formatSessionTime(startDate) : "",
    endedAtText: endDate ? formatSessionTime(endDate) : "",
  };
};

const startDay = async () => {
  if (!userId.value) {
    alert("Please log in first.");
    return;
  }
  // Lock-in on: Start Day starts the server 8-hour day (wake time = now when there is no plan yet / it has not arrived),
  // via the same hours prompt + confirm as the card. The legacy session is written by confirmDayStart.
  if (lockInToday.value && !eh.running.value && isToday(selectedDayIndex.value)) {
    try {
      if (eh.phase.value === 'none') {
        const d = new Date(); const wakeTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const n = countableIndexes(selectedDayRoutine.value || [], eh.phaseInfo.value.dayKey || '').length;
        await eh.savePlan({ wakeTime, taskCount: Math.max(1, n) });
      }
      if (eh.phase.value === 'ready') { openDayPrompt(); if (dayPromptOpen.value) return; }
    } catch (e) { console.warn('start 8h day:', e && e.message); ehStartError.value = (e && e.message) || 'Could not start the 8-hour day'; }
  }

  const today = getTodayId();
  const now = new Date();
  const userSettingsRef = doc(db, "userSettings", userId.value);

  await setDoc(userSettingsRef, {
    daySessions: {
      [today]: {
        started: true,
        ended: false,
        startTime: serverTimestamp(),
        endTime: null,
        updatedAt: serverTimestamp(),
      }
    }
  }, { merge: true });

  daySession.value = {
    started: true,
    ended: false,
    startTime: now,
    endTime: null,
    startedAtText: formatSessionTime(now),
    endedAtText: "",
  };

  alert("Day started!");
};

const endDay = async () => {
  if (!userId.value) {
    alert("Please log in first.");
    return;
  }

  if (!daySession.value.started) {
    alert("Start your day first.");
    return;
  }

  const today = getTodayId();
  const now = new Date();
  const userSettingsRef = doc(db, "userSettings", userId.value);

  await setDoc(userSettingsRef, {
    daySessions: {
      [today]: {
        started: true,
        ended: true,
        endTime: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    }
  }, { merge: true });

  daySession.value.ended = true;
  daySession.value.endTime = now;
  daySession.value.endedAtText = formatSessionTime(now);

  alert("Day ended!");
};



let transferBusy = false;
const transferTask = async () => {
  if (transferBusy) return;
  if (blockIfShut()) return false;
  if (!userId.value || selectedTransferTaskIndex.value === null || selectedTransferDay.value === null) {
    console.warn("Invalid task or day selection");
    return;
  }

  const currentDayIndex = selectedDayIndex.value;
  const targetDayIndex = Number(selectedTransferDay.value);
  if (!Number.isInteger(targetDayIndex) || currentDayIndex === targetDayIndex) {
    console.warn("Cannot transfer task to the same day");
    return;
  }

  if (blockIfLocked(currentDayIndex) || blockIfLocked(targetDayIndex)) { closeTransferModal(); return; }
  const currentDay = days[currentDayIndex] && days[currentDayIndex].day;
  const targetDay = days[targetDayIndex] && days[targetDayIndex].day;
  const picked = (selectedDayRoutine.value || [])[selectedTransferTaskIndex.value];
  if (!picked || !currentDay || !targetDay) { closeTransferModal(); return; }
  const key = moveKey(picked);

  transferBusy = true;
  try {
    // One transaction: hide today in place and append tomorrow together. A shorter today list is what the phone rejected.
    // If the transaction fails, neither day changes. There is no second write to undo.
    const committed = await runTransaction(db, async (tx) => {
      const srcRef = doc(db, 'weeklyRoutines', `${userId.value}_${currentDay}`);
      const dstRef = doc(db, 'weeklyRoutines', `${userId.value}_${targetDay}`);
      const srcSnap = await tx.get(srcRef);
      const dstSnap = await tx.get(dstRef);
      const src = srcSnap.exists() ? [...(srcSnap.data().tasks || [])] : [];
      const dst = dstSnap.exists() ? [...(dstSnap.data().tasks || [])] : [];
      const preview = atomicMove(src, dst, key);
      if (!preview.ok) { const err = new Error('task missing from stored list'); err.code = 'not-found'; throw err; }
      const moving = movedTask(strictOn.value ? carryTask(preview.raw) : preview.raw);
      const plan = atomicMove(src, dst, key, moving);
      tx.set(srcRef, { tasks: dropUndefined(plan.nextSrc), updatedAt: serverTimestamp() }, { merge: true });
      tx.set(dstRef, { tasks: dropUndefined(plan.nextDst), updatedAt: serverTimestamp() }, { merge: true });
      return plan;
    });
    if (selectedDayIndex.value === currentDayIndex) selectedDayRoutine.value = visibleTasks(committed.nextSrc);
    transferNotification.value = `Task "${committed.raw.title}" moved to ${targetDay}`;
    setTimeout(() => { transferNotification.value = null; }, 3000);
    closeTransferModal();
  } catch (error) {
    console.error('Error transferring task:', error);
    if (!lockMessage(error)) alert(transferFailure(error));
  } finally { transferBusy = false; }
};
const resetTasksToIncomplete = async (dayIndex = selectedDayIndex.value, isCurrent = () => true) => {
  if (!userId.value || dayIndex === -1) return;

  const selectedDay = days[dayIndex];
  const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${selectedDay.day}`);

  try {
    const docSnap = await getDoc(selectedDayDocRef);
    if (!isCurrent()) return; // user already moved to another tab
    if (!docSnap.exists()) {
      console.warn("No tasks to reset for this day.");
      return;
    }

    const existingTasks = docSnap.data().tasks || [];

    // Only reset if there are completed tasks to avoid unnecessary updates
    // An early completion for a coming day (completedFor, from the evening planning window) is kept: it belongs to that day.
    const keepEarly = (t) => !!(t && t.completedFor && t.completedFor >= localYMD());
    const hasCompletedTasks = existingTasks.some(task => task.completed && !keepEarly(task));
    if (!hasCompletedTasks) {
      console.log(`No completed tasks to reset for ${selectedDay.day}.`);
      return;
    }

    const resetTasks = existingTasks.map(task => keepEarly(task) ? task : resetSubtasks({
      ...task,
      completed: false
    }));

    // Prevent streak logic from triggering on past days (rolling tabs: a tab is today or ahead, never past)
    const isPastDay = tabDateFor(dayIndex) < getTodayId();

    // Update Firestore
    await updateDoc(selectedDayDocRef, {
      tasks: resetTasks,
      updatedAt: serverTimestamp(),
      ...(isPastDay && { skipStreakUpdate: true }) // optional flag if you use it elsewhere
    });

    if (isCurrent() && days[selectedDayIndex.value].day === selectedDay.day) {
      selectedDayRoutine.value = resetTasks;
    }

    console.log(`✅ Tasks for ${selectedDay.day} were reset to incomplete.`);
  } catch (error) {
    console.error("❌ Error resetting tasks:", error);
  }
};







const fetchUserName = async (userId) => {
  try {
    const userDocRef = doc(db, 'users', userId); // Ensure you have a `users` collection
    const userDocSnapshot = await getDoc(userDocRef);

    if (userDocSnapshot.exists()) {
      return userDocSnapshot.data().name; // Assuming the user's name is stored under `name`
    } else {
      console.warn('User document not found');
      return 'Unknown User';
    }
  } catch (error) {
    console.error('Error fetching user name:', error);
    return 'Error Fetching User';
  }
};




// Add Task button: a free user already at today's limit goes straight to the paywall instead of opening the form.
const onAddClick = async () => {
  try {
    if (userId.value) {
      const g = gateCache && Date.now() - gateCache.at < 60000 ? gateCache : await fetchGateData();
      const res = checkDailyLimit(g.pro, getTodayId(), [...g.lists, g.extra, [...pendingAdds.values()]], scheduledList.value || []);
      if (!res.ok && !g.pro) { goUpgradeForLimit(); return; }
    }
  } catch (e) { console.error('limit pre-check', e); }
  openModal('task');
};
const openModal = (type = 'task', index = null, title = '') => {
  sfx('open');
  if (type === 'calendar') {
    selectedTaskIndex.value = index; // Store task index
    selectedTaskTitle.value = title || "Task Reminder";
    isModalOpen.value = true;
  } else {
    // Date chip: prefill with the selected tab's real date (rolling tabs); today's tab leaves it empty (= today), as before.
    if (type === 'task' && !isViewingToday.value && selectedDayDate.value > getTodayId()) {
      if (!newTask.value.dueDate) newTask.value.dueDate = selectedDayDate.value;
      if (newTask.value.sched && !newTask.value.sched.on) newTask.value.sched.date = selectedDayDate.value;
    }
    modalOpen.value = true;
    prefetchGate();
  }
};

const showCompleted = ref(false);

// ─── Today sort/filter (prefs in localStorage; logic in @/utils/taskView) ───
const { prefs: viewPrefs } = useTaskViewPrefs();
const effectivePrefs = computed(() => (new Date().getDay() === selectedDayIndex.value ? normalizePrefs(viewPrefs.value) : normalizePrefs(null)));
// Future date -> Schedule, except the day tab being viewed: adding from that tab saves a normal card in its day list.
const deferTo = (d) => (d && d === viewTabDate.value ? '' : deferredDateFor(d, getTodayId()));
// Copies not active yet on the viewed date (e.g. a Daily task created today, on earlier days of this week) are hidden, never deleted.
const viewTabDate = computed(() => tabDays.value[selectedDayIndex.value]?.date || '');
const staleHere = (t) => isStaleOnTab(t, selectedDayIndex.value, viewTabDate.value, todayStr.value); // leftovers from a past occurrence of this weekday
const dayTasks = computed(() => selectedDayRoutine.value.filter((t) => !isHiddenOnDate(t, viewTabDate.value) && !staleHere(t)));
const bucketDayTasks = computed(() => filterByBucket(dayTasks.value, activeTaskCategory.value)); // list / progress / points; lock + session still use the full day
const hasHiddenCopies = computed(() => dayTasks.value.length !== selectedDayRoutine.value.length);
const viewItems = computed(() => viewTasks(filterByBucket(selectedDayRoutine.value, activeTaskCategory.value), effectivePrefs.value).filter((i) => !isHiddenOnDate(i.task, viewTabDate.value) && !staleHere(i.task)));
const onTaskBucket = (next) => { setActiveTaskCategory(userId.value, next); };
const displayTasks = computed(() => viewItems.value.map((i) => i.task));
// ---- Plan my day (user picks start + hours; preview; saved only on Confirm) ----
const planOpen = ref(false); const planBusy = ref(false); const planError = ref('');
const openPlanDay = async () => { sfx('open'); if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); } planError.value = ''; planOpen.value = true; };
const onPlanPreviewed = (p) => { if (voMuted.value || document.hidden) return;
  speakLive(p.unplaced.length ? `Here's your plan. ${p.unplaced.length} task${p.unplaced.length === 1 ? " doesn't" : "s don't"} fit. Add hours or confirm.` : `Here's your plan, ${p.start} to ${p.end}. Confirm and I'll set the times.`); };
const onPlanConfirm = async (p) => {
  planBusy.value = true; planError.value = ''; let saved = 0; let failed = 0;
  for (const c of planChanges(p)) {
    try { const live = (selectedDayRoutine.value || []).find((t) => taskKey(t) === taskKey(c.task)) || c.task; await editTask(agentIdx(live), live, { startTime: c.startTime }); saved++; } catch (e) { console.error('plan day', e && e.message); failed++; }
  }
  planBusy.value = false;
  if (failed) { planError.value = `${failed} start time${failed === 1 ? '' : 's'} could not be saved. ${saved ? `${saved} saved.` : ''}`; return; }
  planOpen.value = false; showNoteToast(saved ? `Day planned: ${saved} start time${saved === 1 ? '' : 's'} set` : 'Day planned: times already matched');
};
// ---- Day templates ----
// What "Save template" would actually store (dupes/won't-do dropped), so the header count matches the saved count.
const templateItemCount = computed(() => { const r = makeTemplate('x', dayTasks.value); return r.ok ? r.template.items.length : 0; });
const { templates: dayTemplates, load: loadDayTemplates, save: storeDayTemplate, remove: dropDayTemplate } = useDayTemplates();
const tplOpen = ref(false); const tplBusy = ref(false); const tplError = ref(''); const tplNote = ref('');
const openTemplates = async () => { if (!gatePro(_proRouter, 'templates')) return; sfx('open'); if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); } tplError.value = ''; tplNote.value = ''; tplOpen.value = true; loadDayTemplates(userId.value); };
const saveDayTemplate = async ({ name, withTimes }) => {
  const r = makeTemplate(name, dayTasks.value, { withTimes }); if (!r.ok) { tplError.value = r.error; return; }
  tplBusy.value = true; tplError.value = '';
  try { await storeDayTemplate(userId.value, r.template); tplNote.value = `Saved “${r.template.name}” (${r.template.items.length} tasks).`; } catch (e) { tplError.value = 'Saved on this phone only (could not sync).'; console.warn('template save', e && e.code); }
  tplBusy.value = false;
};
const removeDayTemplate = async (t) => { try { await dropDayTemplate(userId.value, t.id); tplNote.value = `Deleted “${t.name}”.`; } catch (e) { tplError.value = 'Could not sync the delete.'; } };
const applyDayTemplate = async (tpl) => {
  if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
  tplBusy.value = true; tplError.value = ''; tplNote.value = '';
  const { toAdd, skipped } = applyTemplate(tpl, selectedDayRoutine.value); let added = 0; let blocked = 0; let failed = 0;
  for (let i = 0; i < toAdd.length; i++) {
    const it = toAdd[i];
    try { const snap = await assistantExecutor.snapshot(); const v = validateCall('create_tasks', { items: [it] }, snap);
      if (!v.ok) { if (v.limit) { blocked = toAdd.length - i; break; } failed++; continue; }
      const r = await assistantExecutor.run('create_tasks', v.args);
      if (r.ok) added++; else if (/limit/i.test(String(r.failed?.[0]?.error || ''))) { blocked = toAdd.length - i; break; } else failed++;
    } catch (e) { console.error('apply template', e && e.message); failed++; }
  }
  tplBusy.value = false;
  const msg = applySummary({ added, skipped: skipped.length, blocked }) + (failed ? ` · ${failed} failed` : '');
  if (failed || blocked) tplError.value = msg; else { tplOpen.value = false; showNoteToast(msg); }
};
// Unique v-for keys: two tasks with the same createdAt|title used to share a key, and Vue's keyed patch could drop a card.
const renderKeyMap = computed(() => { const keys = uniqueRenderKeys(displayTasks.value, taskKey); return new Map(displayTasks.value.map((t, i) => [t, keys[i]])); });
const rkey = (t) => renderKeyMap.value.get(t) || taskKey(t);
// A saved status filter can hide tasks with no other trace on screen: say how many and clear the filter on tap.
const coverage = computed(() => listCoverage({ dayTasks: bucketDayTasks.value, displayTasks: displayTasks.value, isToday: isViewingToday.value, showCompleted: showCompleted.value }));
const revealHidden = () => { if (normalizePrefs(viewPrefs.value).filter !== 'all') viewPrefs.value = { ...normalizePrefs(viewPrefs.value), filter: 'all' }; };
const visibleTaskCount = computed(() => visibleCount(viewItems.value, showCompleted.value));
const reorderable = computed(() => canReorder(effectivePrefs.value) && !hasHiddenCopies.value); // locked day too: a drag only writes sortOrder (slot positions never move)
const realIndex = (task) => (selectedDayRoutine.value || []).indexOf(task);
const onReorder = (list) => { if (reorderable.value && Array.isArray(list)) selectedDayRoutine.value = applyManualOrder(selectedDayRoutine.value, list.map(taskKey), taskKey); };
const reducedMotion = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;

// "n" opens Add task (not while typing or when any modal/overlay is open)
const anyModalOpen = computed(() => !!(modalOpen.value || isModalOpen.value || showWorkoutModal.value || showTimerModal.value || wontDoModalOpen.value ||
  transferModalOpen.value || youtubeModalOpen.value || taskDetailModalOpen.value || showImagePreview.value || voiceOpen.value || askOpen.value || shutdownOpen.value || showFullScreenAnimation.value));
const onShortcutKey = (e) => {
  if (!shouldHandleShortcut(e, anyModalOpen.value)) return;
  e.preventDefault();
  openModal('task');
};
onMounted(() => document.addEventListener('keydown', onShortcutKey));
// Global "Create task" FAB (App.vue): same flow as the old Add Task bar, incl. free/Pro limits.
const onCreateTaskEvt = () => onAddClick();
// ?ask / ?new=1 (global FAB, widget "+" / Quick add widget deep links): handled on mount AND while Home is already open.
const handleHomeQuery = (delay = 0) => {
  const cur = _proRouter.currentRoute.value; if (cur.path !== '/home') return;
  { const ask = parseAsk(cur.query); if (ask.open) { const q = { ...cur.query }; delete q.ask; _proRouter.replace({ query: q }); setTimeout(() => openAssistant(ask.listen), 400 + delay); return; } }
  if (cur.query.menu === 'off' || cur.query.menu === 'tips') { const m = cur.query.menu; const q = { ...cur.query }; delete q.menu; _proRouter.replace({ query: q }); setTimeout(() => (m === 'off' ? (holidayOpen.value = true) : replayTips()), 300 + delay); return; } // ☰ menu: Holiday / day off, Show me tips again
  if (cur.query.new === '1') { const q = { ...cur.query }; delete q.new; _proRouter.replace({ query: q }); setTimeout(onAddClick, 600 + delay); } };
watch(() => [_proRouter.currentRoute.value.query.new, _proRouter.currentRoute.value.query.ask, _proRouter.currentRoute.value.query.menu], ([n, a, m]) => { if (n === '1' || a || m) handleHomeQuery(); });
onMounted(() => { window.addEventListener('cn:create-task', onCreateTaskEvt); handleHomeQuery(); });
onBeforeUnmount(() => window.removeEventListener('cn:create-task', onCreateTaskEvt));
// Robot coach report buttons (components/voiceover/BossBriefing.vue) -> real Home actions on today's list.
const onSergeantAction = async (e) => {
  const { id, taskKey } = (e && e.detail) || {};
  if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
  const task = taskKey ? (selectedDayRoutine.value || []).find((t) => taskKeyOf(t) === taskKey) : null;
  if (id === 'start-day') openDayPrompt();
  else if (id === 'set-reminder' && task) openModal('calendar', realIndex(task), task.title);
  else if (id === 'open-task' && task) openTaskDetailModal(task);
};
onMounted(() => window.addEventListener('cn:sergeant', onSergeantAction));
onBeforeUnmount(() => window.removeEventListener('cn:sergeant', onSergeantAction));
onBeforeUnmount(() => document.removeEventListener('keydown', onShortcutKey));



// Close Modal
const closeModal = () => {
  isModalOpen.value = false;
  reminder.value = { date: "", time: "", repeat: "" };
  reminderError.value = '';
  modalOpen.value = false
};
const selectedDayIndex = ref(-1);
// Fresh Add-task form. Repeat defaults to "Just once" (one-time); Daily/Weekly are opt-in.
const blankTask = () => ({
  title: '', anonymous: false, time: '', priority: 'low', labels: labelsForBucket(activeTaskCategory.value), notes: '', selectedDays: [], position: 0, type: 'one-time',
  dueDate: '', startTime: '', estimateMin: '', nextAction: '', status: 'todo', pendingOn: '',
  sched: blankSchedule(),
  reminder: { datetime: '', repeat: '' },
  category: activeTaskCategory.value === 'work' ? 'work' : '', remindOffsets: [], location: '', travelMin: 15, // B44 extras (taskExtras.js)
});
const newTask = ref(blankTask());


const error = ref('');
const editingTask = ref(null);
const editedTask = ref({title: '', time: '', priority: 'low', labels: [], notes: ''});
const searchQuery = ref('');


// Header date is derived from the one source of truth (selectedDayIndex) so it can never lag behind the active tab.
const currentDate = computed(() => {
  if (selectedDayIndex.value === -1) return getCurrentDate();
  const d = new Date(`${tabDateFor(selectedDayIndex.value)}T12:00:00`); // same rolling helper as the tabs and agenda
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(d);
});

let weeklyRoutines = [];

let fetchSeq = 0; // rapid day switching: only the latest fetch may write the routine
const dayLoadError = ref('');
const dayWriteHold = new Set(); // task keys whose delete write has not settled; the listener must not replace the list
const fetchSelectedDayRoutine = async () => {
  if (!userId.value || selectedDayIndex.value === -1) return;
  const seq = ++fetchSeq;

  const selectedDay = days[selectedDayIndex.value];
  const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${selectedDay.day}`);

  try {
    const selectedDayDocSnapshot = await getDoc(selectedDayDocRef);
    if (seq !== fetchSeq) return; // a newer day was selected meanwhile

    if (selectedDayDocSnapshot.exists()) {
      let tasks = withSavedTimer(selectedDayDocSnapshot.data().tasks || []);

      // Old-week reset: a task completed before this weekday's most recent (local) occurrence is left over from a
      // previous week -> incomplete again. Completions from the current occurrence (e.g. today) are never touched.
      // (The old check compared data.json's empty `date` with a UTC getTodayDate(), so it never ran.)
      const dayIdx = selectedDayIndex.value;
      const nowMs = Date.now();
      if (timersChanged(tasks, clearExpiredTimers(tasks, nowMs))) {
        const cleared = clearExpiredTimers(tasks, nowMs);
        try { tasks = await mutateDay(selectedDay.day, (live) => clearExpiredTimers(live, nowMs)); }
        catch (e) {
          console.warn('expired timer clear skipped:', e && (e.code || e.message));
          tasks = cleared; // still drop the dead timer locally so a stuck timerActive cannot keep focus running
        }
        if (seq !== fetchSeq) return;
      }
      if (!isDayLocked(selectedDay.day) && tasks.some((t) => isStaleCompletion(t, dayIdx))) { // (8-hour locked day is never reset)
        if (seq !== fetchSeq) return; // stale: no reset write for a day that is no longer selected
        const now = new Date();
        // Day rollover: completed one-time tasks (incl. repeat-series copies) from an earlier day leave the list; recurring ones reset.
        const resetStale = (list) => { rememberCompleted(localStorage, (list || []).filter((t) => t && t.type === 'one-time' && isStaleCompletion(t, dayIdx, now))); return pruneStaleDay(list, dayIdx, now).map((t) => (isStaleCompletion(t, dayIdx, now)
          ? resetSubtasks({ ...t, completed: false, completedAt: null, timerActive: false, timerStartedAt: null, timerEndTime: null, timerStoppedAt: null })
          : t)); };
        // A rejected write (e.g. shut 8-hour window, offline) must never hide the day's tasks: show the server copy as-is.
        try { tasks = await mutateDay(selectedDay.day, resetStale); } catch (e) { console.warn('old-week reset skipped:', e && (e.code || e.message)); }
        if (seq !== fetchSeq) return;
      }

      selectedDayRoutine.value = withSavedTimer(visibleTasks(tasks));
      if (isViewingToday.value) todayListLoaded.value = true;
      dayLoadError.value = '';
    } else {
      selectedDayRoutine.value = [];
      if (isViewingToday.value) todayListLoaded.value = true;
      dayLoadError.value = '';
    }
  } catch (error) {
    console.error('Error fetching tasks for the selected day:', error);
    if (seq === fetchSeq) dayLoadError.value = dayReadFailure(error, (selectedDayRoutine.value || []).length > 0);
  }
};

const days = data.days;
const showTimerModal = ref(false);
const selectedTimerDuration = ref(5); // default to 5 minutes

const startTimer = async (opts = {}) => {
  if (blockIfShut()) return false;
  if (!opts.auto && !gatePro(_proRouter, 'timer')) { showTimerModal.value = false; return false; }
  if (selectedTimerTaskIndex.value === null) return;
  { const lk = lockedFocus(selectedDayRoutine.value || []); // auto-started focus: no other timer until it ends / is ended early
    if (lk && lk !== selectedDayRoutine.value[selectedTimerTaskIndex.value]) { showNoteToast(focusLockMessage(lk), { error: true }); selectedTimerTaskIndex.value = null; return false; }
    if (lk) { selectedTimerTaskIndex.value = null; return false; } }

  const at0 = selectedTimerTaskIndex.value;
  const before0 = selectedDayRoutine.value[at0];
  const continued = resumeSavedPlay(before0, savedFocusTimer(), Date.now());
  if (continued) {
    const openFocus = !opts.lock && !!focusModeOn.value;
    const shown = (continued.timerEndTime === before0.timerEndTime && (continued.timerPausedAt || null) === (before0.timerPausedAt || null) && continued.timerStartedAt === before0.timerStartedAt) ? before0 : continued;
    if (shown !== before0) {
      selectedDayRoutine.value[at0] = shown;
      try {
        const dayName = days[selectedDayIndex.value].day;
        const { timerActive, timerStartedAt, timerEndTime, timerDurationMinutes, timerPausedAt, focusLock, timerPomo } = shown;
        await commitDayTasks(userId.value, dayName, (live) => {
          const next = patchTimerOnList(live, (t) => sameTask(t, before0), { timerActive, timerStartedAt, timerEndTime, timerDurationMinutes, timerPausedAt, focusLock, timerPomo });
          if (!next) { const err = new Error('task missing from stored list'); err.code = 'not-found'; throw err; }
          return next;
        });
      } catch (e) {
        if (selectedDayRoutine.value[at0] === shown) selectedDayRoutine.value[at0] = before0;
        if (!lockMessage(e)) showNoteToast(writeFailureMessage(e, before0 && before0.title, 'keep the timer for'), { error: true });
        return false;
      }
    }
    rememberTimer(shown, openFocus);
    if (openFocus) focusScreenKey.value = taskKey(shown);
    showTimerModal.value = false;
    selectedTimerTaskIndex.value = null;
    return true;
  }

  const pomo = !!(opts && opts.pomo === true);
  const totalMinutes = pomo ? POMO.work :
      (Number(selectedTimerHours.value) * 60) +
      Number(selectedTimerMinutes.value);

  if (totalMinutes <= 0) {
    alert("Please select a duration.");
    return;
  }

  const now = Date.now();
  const durationMs = totalMinutes * 60 * 1000;
  const endTime = now + durationMs;

  const task = {
    ...selectedDayRoutine.value[selectedTimerTaskIndex.value],
    ...(!pomo && opts.override != null ? overridePatch(totalMinutes, opts.override, now) : {}),
    timerActive: true,
    timerStartedAt: new Date(now).toISOString(),
    timerEndTime: new Date(endTime).toISOString(),
    timerDurationMinutes: totalMinutes,
    timerPausedAt: null,
    focusLock: !!(opts && opts.lock === true), // auto-start (scheduled time / iOS Focus) locks the session
    timerPomo: null,
    ...(pomo ? startPomoPatch(now) : {}),
  };

  const at = selectedTimerTaskIndex.value, before = selectedDayRoutine.value[at];
  selectedDayRoutine.value[at] = task;
  const openFocus = !opts.lock && !!focusModeOn.value;
  rememberTimer(task, openFocus);
  if (openFocus) focusScreenKey.value = taskKey(task);

  // Update this task in place with a normal write. A transaction reports "unavailable" even when the phone is online,
  // and the old catch labeled every failure as a lost connection. Roll the card back if the write fails.
  try {
    const dayName = days[selectedDayIndex.value].day;
    const { timerActive, timerStartedAt, timerEndTime, timerDurationMinutes, timerPausedAt, focusLock, timerPomo } = task;
    const saved = await commitDayTasks(userId.value, dayName, (live) => {
      const next = patchTimerOnList(live, (t) => sameTask(t, before), { timerActive, timerStartedAt, timerEndTime, timerDurationMinutes, timerPausedAt, focusLock, timerPomo });
      if (!next) { const err = new Error('task missing from stored list'); err.code = 'not-found'; throw err; }
      return next;
    });
    const idx = (selectedDayRoutine.value || []).findIndex((t) => sameTask(t, before));
    if (idx >= 0) selectedDayRoutine.value[idx] = withSavedTimer([saved.find((t) => sameTask(t, before)) || task])[0];
  } catch (e) {
    if (selectedDayRoutine.value[at] === task) selectedDayRoutine.value[at] = before;
    clearFocusTimer(localStorage);
    if (openFocus) focusScreenKey.value = '';
    if (!lockMessage(e)) { console.error('start timer:', e); showNoteToast(writeFailureMessage(e, before && before.title, 'start the timer for'), { error: true }); }
    return false;
  }
  sfx('timerStart');
  scheduleTimerDone(task); // iOS: on-device notification at end time (JS timers stop when backgrounded)

  showTimerModal.value = false;
  selectedTimerTaskIndex.value = null;
  // The screen was opened above, before the save, so a reload during the write still restores it.

  startCountdownWatcher();
};
// Function to update the displayed current date
const updateCurrentDate = () => {}; // kept for callers: currentDate is now a computed of selectedDayIndex



// Watch for tab (day) changes and update the current date
watch(selectedDayIndex, updateCurrentDate);

// Function to get motivational messages for milestones
// On mounted, set the initial date to today's tab
onMounted(() => {
  const todayIndex = new Date().getDay();
  selectedDayIndex.value = todayIndex; // Initialize to today's tab
  updateCurrentDate(); // Update the displayed current date
});
// Synchronous: selection (and so header date, isSelected, tab highlight) flips immediately; updateRoutine starts the
// single async fetch whose result only applies while it is still the latest (fetchSeq guard).
const selectDate = (index) => {
  selectedDayIndex.value = index;
  updateRoutine(); // clears the old day's list and kicks off the (sequence-guarded) fetch
};

const getSelectedDayRoutine = () => {
  return (selectedDayIndex.value !== -1 && weeklyRoutines?.tasks) || [];
};



const updateRoutine = () => {
  selectedDayRoutine.value = getSelectedDayRoutine();
  fetchSelectedDayRoutine();

};

const sortedSelectedDayRoutine = computed(() => {
  return selectedDayRoutine.value.slice().sort((a, b) => {
    // If both tasks have the same completion status, sort by time
    if (a.completed === b.completed) {
      return new Date('1970/01/01 ' + a.time) - new Date('1970/01/01 ' + b.time);
    }
    // If task A is completed and task B is not, A comes first
    return a.completed ? -1 : 1;
  });
});

const deleteTask = async (index, { skipConfirm = false } = {}) => { // skipConfirm: the assistant already showed its own confirm card
  // Delete is allowed in every session state, including a running lock-in and after it ends. Other actions keep their own gates.
  gateCache = null; gatePrefetch = null; pendingAdds.clear(); // a deleted task frees its slot under the daily limit (next check refetches)
  const confirmed = skipConfirm || confirm("Are you sure you want to delete this task?");
  if (!confirmed) return false;
  const dayName = days[selectedDayIndex.value].day;
  const target = selectedDayRoutine.value[index];
  if (!target || !userId.value) return false;
  try {
    // Tasks created for several weekdays (Daily / ticked days) are separate copies sharing createdAt+title: offer to remove them all.
    let alsoDays = [];
    if (target.type === 'recurring' && target.createdAt) {
      const byDay = {};
      await Promise.all(days.map(async (d) => { if (d.day !== dayName) byDay[d.day] = await loadDayTasks(userId.value, d.day); }));
      alsoDays = seriesDays(byDay, target, dayName);
    }
    const removeAll = !skipConfirm && alsoDays.length > 0 &&
      confirm(`This task repeats on ${alsoDays.length} other day${alsoDays.length > 1 ? 's' : ''} (${alsoDays.join(', ')}).\n\nOK = delete it from all days\nCancel = delete only from this day`);

    let seriesScope = 'this';
    if (target.templateId && !skipConfirm) seriesScope = confirm('This task repeats.\n\nOK = delete this and all future occurrences\nCancel = delete only this one') ? 'future' : 'this';
    const hold = taskKey(target);
    const same = (t) => sameTask(t, target);
    dayWriteHold.add(hold); // only while the write is in flight, so a confirm dialog does not freeze other tasks
    try {
      // The day list is removed first. A running session, a met goal, a timer, or a focus lock is not a veto.
      let next;
      // Hide in place. A shorter list is rejected while a session runs, so the first attempt is already the form the rules allow.
      next = await commitDayTasks(userId.value, dayName, (tasks) => markTaskRemoved(tasks, same));
      if (taskStillVisible(next, same)) throw Object.assign(new Error('still-there'), { code: 'permission-denied' });
      next = visibleTasks(next);
      selectedDayRoutine.value = next; // UI follows the committed list, never a local splice
      if (target) cancelTaskNotifications(target);
      if (target.scheduledId) {
        try { scheduledList.value = await mutateScheduled(userId.value, (l) => deleteTaskScope(l, target, seriesScope, tabDays.value[selectedDayIndex.value]?.date || getTodayId()), { allowWhenShut: true }); }
        catch (e) { showNoteToast("The task was removed. Its repeat schedule could not be updated.", { error: true }); }
      }
      if (removeAll) {
        for (const d of alsoDays) await mutateDay(d, (tasks) => withoutSeries(tasks, target));
      }
      return true;
    } finally {
      dayWriteHold.delete(hold);
    }
  } catch (e) {
    const msg = deleteFailureMessage(e);
    console.error('Error deleting task:', e);
    error.value = msg;
    showNoteToast(msg, { error: true });
    return false;
  }
};
// Computed property to get the index of the top-most incomplete task
const topIncompleteTaskIndex = computed(() => {
  return selectedDayRoutine.value.findIndex((task) => !task.completed);
});

const { soundEnabled, playSound, toggleSound, markUserCompletion, watchMilestones } = useSounds();

// Stable task identity for transactional updates (id when both have one, else createdAt|title).
const sameTask = (a, b) => !!a && !!b && ((a.id && b.id) ? a.id === b.id : taskKey(a) === taskKey(b));
// Full-screen celebrations (PointsCelebration): queued so a completion and a vault unlock never overlap.
const celebration = ref(null); const celebQueue = []; let celebId = 0;
const celebrate = (c) => { celebQueue.push({ ...c, id: ++celebId }); if (!celebration.value) celebration.value = celebQueue.shift(); };
const nextCelebration = () => { celebration.value = celebQueue.shift() || null; };
const cheerFor = (n, of) => (n === of ? `${of}/${of} tasks this session — next session opens right away! 🚀` : n === Math.ceil(of / 2) ? `Nice! ${n} of ${of} — halfway there 💪` : `${n}/${of} tasks this session`);
const completionPoints = (t) => (gpOn.value ? GP.sizePoints(t, chipValues(t).minutes) : chipValues(t).points);
const toggleTaskCompletion = async (index) => {
  // Completing works during the shutdown too (any day, incl. tomorrow's planned tasks): the server counts the lock-in result only
  // inside the window, streak/boss only run for today's tab, so a late completion credits its own day and nothing else.
  const task = { ...selectedDayRoutine.value[index] }; // Create a copy of the task to avoid direct mutation
  task.completed = !task.completed; // Toggle the completed state
  startSpinning(index);
  if (task.completed) {
    if (task.alarmId) { clingAlarm.cancel(task.alarmId).catch(() => {}); task.alarmId = null; task.alarmAt = null; } // boss alarm: done before it rang
    markUserCompletion();
    sfx("complete"); // central sfx (same Sounds setting)
    const completedNow = new Date().toISOString();

    task.completedAt = completedNow;
    Object.assign(task, task.timerEndTime ? overtimeStamp(ringDurationMs(task), ringOvertimeMs(task, Date.parse(completedNow))) : overtimeStamp(0)); // overtime penalty input
    if (task.timerEndTime) recordEstimateActual(task, ringElapsedMs(task, Date.parse(completedNow)) / 60000); // personalized estimates
    task.completedFor = (!isToday(selectedDayIndex.value) && isShutdown() && days[selectedDayIndex.value]?.day === planTomorrowDayName()) ? localYMDOffset(1) : null; // early (planning window) -> tomorrow's
    task.timerActive = false;
    task.timerStoppedAt = completedNow;
    cancelTaskNotifications(task);

    userCredits.value += 10;
    if (isToday(selectedDayIndex.value)) { const of = core.TASKS_PER_SESSION; const n = sessionTasksDone.value + 1;
      const ot = overtimeInfo(completionPoints(task), task); if (ot.lost > 0) warnHaptic();
      celebrate({ kind: 'task', title: 'Task done! 🎉', points: ot.earned, penalty: ot.lost > 0 ? ot : null, ms: ot.lost > 0 ? 4200 : undefined, cheer: cheerFor(n, of) }); }
    if (isToday(selectedDayIndex.value)) { const left = (selectedDayRoutine.value || []).filter((t, i) => i !== index && !t.completed).length;
      window.dispatchEvent(new window.CustomEvent('cn:sergeant-ack', { detail: { left } })); }

    // No push on completion (removed: it pinged every finished task).
  } else {
    sfx('tap'); // un-complete: light tap
    task.completedAt = null;
    Object.assign(task, overtimeStamp(0)); // un-complete: the credited (penalised) points come off exactly, the stamp goes
    task.completedFor = null;
    task.timerStoppedAt = null;
    task.timerActive = false;
    cancelLocal(timerKey(task));
    userCredits.value -= 10;
  }

  if (isToday(selectedDayIndex.value)) onBossToggle(task).finally(() => updateStreakOnCompletion(task)); // both directions; pending ignored
  if (task.completed) setTimeout(() => coachStart('first-task-done'), 1200); // coach: first lesson once a task is done

  // Remove one-time tasks from the UI immediately (a locked day keeps every task: completed ones stay in place)
  // Locked = the UI lock state OR the lock source (server/cached lock). While the 8-hour state is still loading (cold start from a
  // widget / Live Activity / notification action) selectedDayLocked is false; removing the task then was rejected by the rules
  // (locked arrays never shrink) -> the card vanished from Done and an in-app completion was never stored (no points).
  const lockedToggle = completionKeepsInPlace({ uiLocked: selectedDayLocked.value, sourceLocked: isDayLocked(days[selectedDayIndex.value]?.day), shutLocked: !!shutDayName() && shutDayName() === days[selectedDayIndex.value]?.day });
  // Completed tasks (one-time and repeat-series copies too) stay in place in the Completed section for the rest of the day;
  // completed one-time tasks leave the list at the day rollover (pruneStaleDay on the next load of this weekday).
  const before = selectedDayRoutine.value[index];
  selectedDayRoutine.value.splice(index, 1, task);

  try {
    // Update that task on the stored list. Existing slots keep createdAt and points, so a running session accepts the write.
    await commitDayTasks(userId.value, days[selectedDayIndex.value].day, (tasks) => {
      const at = tasks.findIndex((t) => sameTask(t, task));
      if (at < 0) return tasks;
      const row = { ...tasks[at], completed: task.completed, completedAt: task.completedAt, completedFor: task.completedFor || null, overDurSec: task.overDurSec ?? null, overSec: task.overSec ?? null, timerActive: false, timerStoppedAt: task.timerStoppedAt };
      const next = tasks.slice();
      next[at] = row;
      return next;
    });
    console.log("Task completion updated successfully");
  } catch (error) {
    console.error("Error updating task completion:", error);
    showNoteToast(writeFailureMessage(error, task.title, 'save'), { error: true });
    const at = selectedDayRoutine.value.findIndex((t) => sameTask(t, task));
    if (at >= 0 && before) selectedDayRoutine.value.splice(at, 1, before); // write rejected: never lose the card, show the stored state
    return false;
  }

  if (task.templateId && userId.value) { // routine completion log (doneOn) + repeat-after-completion next date
    try { scheduledList.value = await mutateScheduled(userId.value, (l) => markRoutineDone(l, task, getTodayId(), task.completed)); } catch (e) { console.warn('routine log', e); }
  }
  if (lockedToggle && !isShutdown()) eh.reportProgress(); // server recounts earned points from the day doc (server clock)
  checkAllTasksCompleted();
  await saveDailyPerformance();
  // Completed tasks stay in the routine (the Done section renders them); the Done section keeps whatever state the user chose.
  // (Previously `filter(... || showCompleted)` was missing .value and then forced showCompleted=false, collapsing Done on every tap.)
};

// iOS widget "complete" taps: drained through the SAME toggleTaskCompletion path (points, streak, boss, report, one-time removal).
// mode 'effects': the widget-complete function already stored completed=true; flip the local copy back once so the app's path runs exactly once.
const widgetComplete = async (taskId, mode) => {
  if (!userId.value || !isToday(selectedDayIndex.value)) return false; // only today's tab; retried on next open/foreground
  const i = selectedDayRoutine.value.findIndex((t) => t && widgetTaskId(t) === taskId);
  if (i < 0) return false;
  const t = selectedDayRoutine.value[i];
  if (t.completed && mode !== 'effects') return true; // idempotent
  if (mode === 'effects') { const { widgetEffectsPending, ...rest } = t; selectedDayRoutine.value.splice(i, 1, { ...rest, completed: false }); }
  return (await toggleTaskCompletion(i)) !== false;
};
// Widget tap made before midnight, drained after: mark the task done on the day it was made (that day's doc), instead of dropping it.
// Points/streak for that past day are not re-run (the streak day has already closed). Locked day / missing task: acked as no-op.
widgetComplete.prior = async (taskId, dayName) => {
  if (!userId.value || !dayName) return !!userId.value;
  const at = new Date().toISOString();
  await mutateDay(dayName, (tasks) => tasks.map((t) => (t && !t.completed && widgetTaskId(t) === taskId ? { ...t, completed: true, completedAt: at, timerActive: false, widgetEffectsPending: false, ...(t.timerEndTime ? overtimeStamp(ringDurationMs(t), ringOvertimeMs(t, Date.parse(at))) : overtimeStamp(0)) } : t)));
  return true;
};
widgetComplete.tasks = () => (isToday(selectedDayIndex.value) ? selectedDayRoutine.value : []);
let offWidget = null;
onMounted(() => { if (isNativeIOS()) import('@/utils/widgetSync').then((m) => { offWidget = m.registerWidgetCompleter(widgetComplete); }).catch(() => {}); });
onBeforeUnmount(() => { if (offWidget) offWidget(); });

const wontDoModalOpen = ref(false);
const wontDoReason = ref("");
const selectedWontDoTaskIndex = ref(null);
const wontDoTasks = ref([]); // Separate list for Won't Do tasks

const openWontDoModal = (index) => {
  selectedWontDoTaskIndex.value = index;
  wontDoReason.value = "";
  wontDoModalOpen.value = true;
};
const markTaskAsWontDo = async () => {
  if (blockIfShut()) return false;
  if (selectedWontDoTaskIndex.value === null) return;
  if (blockIfLocked()) { wontDoModalOpen.value = false; return; } // no skipping on a locked day
  if (strictOn.value && !validReason(wontDoReason.value)) return; // "why didn't you?" is mandatory in strict mode
  if (strictOn.value) logStrict('skipped', `${selectedDayRoutine.value[selectedWontDoTaskIndex.value]?.title}: ${wontDoReason.value.trim()}`);

  const task = {
    ...selectedDayRoutine.value[selectedWontDoTaskIndex.value],
    wontDoReason: wontDoReason.value
  };

  // Remove task from routine
  selectedDayRoutine.value.splice(selectedWontDoTaskIndex.value, 1);

  // Add to "Won't Do" list
  wontDoTasks.value.push(task);

  // Firestore: Store "Won't Do" tasks
  try {
    const wontDoDocRef = doc(db, "wontDoTasks", `${userId.value}_${days[selectedDayIndex.value].day}`);
    await setDoc(wontDoDocRef, {
      tasks: wontDoTasks.value,
      updatedAt: serverTimestamp()
    });
    await saveSelectedDayTasks(); // persist removal so it doesn't reappear on reload/transfer

    console.log("Task marked as 'Won't Do' and saved to Firestore.");
  } catch (error) {
    console.error("Error saving 'Won't Do' task:", error);
  }

  // Close modal
  wontDoModalOpen.value = false;
};

const undoWontDo = async (index) => {
  if (blockIfShut()) return false;
  if (blockIfLocked()) return;
  const task = wontDoTasks.value.splice(index, 1)[0];
  selectedDayRoutine.value.push(task);

  // Update Firestore
  const wontDoDocRef = doc(db, "wontDoTasks", `${userId.value}_${days[selectedDayIndex.value].day}`);
  await setDoc(wontDoDocRef, { tasks: wontDoTasks.value, updatedAt: serverTimestamp() });
  await saveSelectedDayTasks().catch((e) => console.warn('Restore not saved:', e));

  console.log("Task restored from 'Won't Do'");
};





const handleDragEnd = async () => {
  // no lock guard: a drag only changes task.sortOrder, positions (locked slot identity) are untouched, so the lock rules allow it
  if (selectedDayIndex.value === -1 || !userId.value) {
    console.error('No selected day or user is not logged in');
    return;
  }

  try {
    // Reference the Firestore document for the selected day and user
    const selectedDayDocRef = doc(
        db,
        'weeklyRoutines',
        `${userId.value}_${days[selectedDayIndex.value].day}`
    );

    // Check if the document exists before updating
    const selectedDayDocSnapshot = await getDoc(selectedDayDocRef);

    if (selectedDayDocSnapshot.exists()) {
      await updateDoc(selectedDayDocRef, {
        tasks: selectedDayRoutine.value, // Save the reordered tasks
        updatedAt: serverTimestamp(),   // Update the timestamp
      });
      console.log('Task order updated successfully in Firestore');
    } else {
      console.warn('Selected day document does not exist. Creating a new one...');
      // Create a new document if it does not exist
      await setDoc(selectedDayDocRef, {
        tasks: selectedDayRoutine.value,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      console.log('New document created and task order saved.');
    }
  } catch (error) {
    console.error('Error updating task order:', error);
  }
};
let tabSeq = 0; // latest tab click wins; older async work must not touch selection or routine
const handleDayTabClick = async (index) => {
  const seq = ++tabSeq;
  const todayIndex = new Date().getDay();
  const needsReset = index !== todayIndex && selectedDayIndex.value !== index;

  selectDate(index); // synchronous selection first (previously the await below let an older click land last)

  if (needsReset) {
    await resetTasksToIncomplete(index, () => seq === tabSeq && selectedDayIndex.value === index);
  }
};


const showFullScreenAnimation = ref(false);

const checkAllTasksCompleted = async () => {

  const allCompleted = selectedDayRoutine.value.every(task => task.completed);

  if (allCompleted) {
    // 🎉 Show completion animation
    showFullScreenAnimation.value = true;
    speak("That's everything! Great work. The rest of the day is yours.");
    fetchSelectedDayRoutine();
    await saveDailyPerformance();

    // Completed one-time tasks stay visible until the day rollover (pruneStaleDay); nothing is removed here.
  }
};


// A day counts once >=1 task is completed (local date). See src/utils/streak.js.
const streakGap = () => Number(userSettingsStreakGap.value) || ALLOWED_GAP_DAYS;

// ---- Discipline Mode ----
const disciplineSettings = ref(defaultDiscipline());
const disciplineWarning = ref(null);
const lossScreen = ref(null);
// Whether today's completions may count toward the streak (Discipline Mode rules).
const discState = ref({});
const bossVictory = ref(null);
const streakGateNow = () => {
  const today = localDateStr();
  return streakGate(disciplineSettings.value, {
    missedToday: isPastDeadline(new Date(), today, disciplineSettings.value.deadline),
    bossSet: discState.value.bossDate === today,
    bossCleared: discState.value.bossClearedDate === today,
  });
};
// One boss per day (today's tab only). Patches the flag on today's tasks.
const setBoss = async (index, task) => { // (boss is not a locked field: allowed on a locked day)
  if (!isToday(selectedDayIndex.value) || !userId.value) return;
  const makeBoss = !task.boss;
  for (let i = 0; i < selectedDayRoutine.value.length; i++) {
    const t = selectedDayRoutine.value[i];
    if (i === index) await patchTask(i, t, { boss: makeBoss });
    else if (t.boss) await patchTask(i, t, { boss: false });
  }
  const today = localDateStr();
  try {
    if (makeBoss) { await setBossForDay(userId.value, today, task.title); discState.value = { ...discState.value, bossDate: today, bossTitle: task.title, bossClearedDate: null }; }
    else { await setBossForDay(userId.value, null, null); discState.value = { ...discState.value, bossDate: null, bossClearedDate: null }; }
  } catch (e) { console.error('Set boss failed:', e); }
};
// Called before the streak update so the gate sees the boss state.
const onBossToggle = async (task) => {
  if (!task?.boss || !userId.value) return;
  const today = localDateStr();
  discState.value = { ...discState.value, bossDate: today, bossClearedDate: task.completed ? today : null };
  try { await setBossCleared(userId.value, today, !!task.completed); } catch (e) { console.error('Boss update failed:', e); }
  if (task.completed) bossVictory.value = { title: task.title };
};
const runDiscipline = async () => {
  if (!userId.value || !disciplineSettings.value.enabled) { disciplineWarning.value = null; bossMsg.value = null; return; }
  const now = new Date(); const today = localDateStr(now);
  runStrictBoss(now, today);
  const w = warningFor(now, today, disciplineSettings.value.deadline, streakStatus.value === 'done');
  disciplineWarning.value = w;
  if (w) {
    const k = `discWarn_${userId.value}_${today}_${w}`;
    try {
      if (!localStorage.getItem(k)) {
        localStorage.setItem(k, '1');
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') { const wn = new Notification('ClingNote deadline', { body: `${w === '30m' ? '30 min' : '2 hours'} left: ${streakProgress.value}/${DAILY_STREAK_MIN} tasks done` }); wn.onclick = () => { try { window.focus(); } catch (e) { /* */ } wn.close(); }; }
      }
    } catch (e) { /* notifications optional */ }
  }
  try {
    discState.value = await loadDisciplineState(userId.value); // boss gate must be known before the recheck
    await recheckStreak('settle'); // B43: count a day that already qualifies before the deadline can settle it as missed
    const r = await settleDeadlines(userId.value, disciplineSettings.value, now, (sd, missed) => tryFreeze(userId.value, sd, missed, rewardsFor(bestStreak.value).freezes),
      { qualifies: (d, st, sd) => storedDayQualifies(userId.value, d, disciplineSettings.value, st, sd) });
    if (r?.credited?.length) { try { const snap = await getDoc(doc(db, 'streaks', userId.value)); if (snap.exists()) applyStreakState(snap.data()); } catch (e) { /* next tick */ } }
    const st = await loadDisciplineState(userId.value);
    discState.value = st;
    if (st?.lossPending) lossScreen.value = st.lossPending;
    checkProgression(st);
    if (r?.missed?.length) await checkStreakOnCompletion();
  } catch (e) { console.error('Discipline settle failed:', e); }
};
// ---- Strict Boss Mode ----
const strictOn = computed(() => !!(strictAllowed.value && disciplineSettings.value.enabled && disciplineSettings.value.strict));
const bossMsg = ref(null);
const idleNudge = ref(null);
const verdictScreen = ref(null);
const bossHidden = ref(false); // user collapsed the boss panel away for this session
const bossLines = computed(() => {
  const out = [];
  if (bossWatchingMsg.value) out.push({ kind: 'watching', text: bossWatchingMsg.value });
  if (idleNudge.value) out.push({ kind: 'idle', text: idleNudge.value, dismissible: true });
  else if (bossMsg.value && bossMsg.value.phase !== 'verdict') out.push({ kind: bossMsg.value.kind, text: bossMsg.value.text });
  return out;
});
// Remember an acknowledged verdict locally too, so a failed Firestore write can't re-open it every tick.
const verdictSeenKey = () => `clingnot-verdict-seen-${userId.value}`;
const verdictSeen = (d) => { try { return localStorage.getItem(verdictSeenKey()) === d; } catch (e) { return false; } };
const deferReason = ref('');
const lastActive = ref(Date.now());
const markActive = () => { lastActive.value = Date.now(); };
const logStrict = (type, detail) => { if (userId.value) logDiscipline(userId.value, type, localDateStr(), detail).catch((e) => console.error('Boss log failed:', e)); };
const bossWatchingMsg = computed(() => {
  if (!strictOn.value || !isToday(selectedDayIndex.value)) return null;
  const b = watchingBlockers(selectedDayRoutine.value);
  return b.length ? bossLine('watching', { title: b[0].title }) : null;
});
const runStrictBoss = (now, today) => {
  if (!strictOn.value) { bossMsg.value = null; idleNudge.value = null; return; }
  const done = streakProgress.value; const min = DAILY_STREAK_MIN; const deadline = disciplineSettings.value.deadline;
  bossMsg.value = bossMessage(now, today, deadline, done, min);
  const open = isToday(selectedDayIndex.value) ? (selectedDayRoutine.value || []).filter((t) => !t.completed && t.status !== 'pending').length : 0;
  if (!idleNudge.value && !anyModalOpen.value && isIdle(lastActive.value, now.getTime(), open)) {
    idleNudge.value = bossLine('idle', { open, idle: IDLE_MINUTES }, String(now.getHours()));
    lastActive.value = now.getTime(); // next nudge after another idle stretch
    try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) { const bn = new Notification('Your robot: focus check', { body: idleNudge.value }); bn.onclick = () => { try { window.focus(); } catch (e) { /* */ } bn.close(); }; } } catch (e) { /* optional */ }
  }
  if (bossMsg.value?.phase === 'verdict' && discState.value.lastVerdictDate !== today && !verdictSeen(today) && !verdictScreen.value) {
    const v = dayVerdict({ done, min, total: (selectedDayRoutine.value || []).filter((t) => t.status !== 'pending').length });
    verdictScreen.value = { v, text: bossMsg.value.text, date: today };
  }
};
const dismissVerdict = async () => {
  const s = verdictScreen.value; verdictScreen.value = null;
  if (!s || !userId.value) return;
  discState.value = { ...discState.value, lastVerdictDate: s.date };
  try { localStorage.setItem(verdictSeenKey(), s.date); } catch (e) { /* private mode */ }
  try {
    await patchDisciplineState(userId.value, { lastVerdictDate: s.date, lastVerdict: { date: s.date, passed: s.v.passed, grade: s.v.grade, done: s.v.done } });
    if (!s.v.passed) await logDiscipline(userId.value, 'verdict-failed', s.date, `${s.v.done}/${s.v.min}, grade ${s.v.grade}`);
  } catch (e) { console.error('Verdict save failed:', e); }
};
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
onMounted(() => ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, markActive, { passive: true })));
onBeforeUnmount(() => ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, markActive)));
// ---- Levels / milestone rewards ----
const levelUp = ref(null);
const rewardScreen = ref(null);
const appTheme = ref('');
const checkProgression = (st) => {
  if (!userId.value) return;
  const lv = levelFor(st?.xp || 0);
  playerLevel.value = lv;
  appTheme.value = st?.theme && rewardsFor(bestStreak.value).themes.includes(st.theme) ? st.theme : '';
  try {
    const kL = `lastLevelSeen_${userId.value}`; const seenL = Number(localStorage.getItem(kL) || 0);
    if (seenL && lv.level > seenL) levelUp.value = lv;
    localStorage.setItem(kL, String(Math.max(seenL, lv.level)));
    const kR = `lastRewardSeen_${userId.value}`; const seenR = Number(localStorage.getItem(kR) || 0);
    const newest = rewardsFor(bestStreak.value).unlocked.filter((m) => m.days > seenR);
    if (newest.length) { rewardScreen.value = newest[newest.length - 1]; localStorage.setItem(kR, String(newest[newest.length - 1].days)); }
  } catch (e) { /* storage optional */ }
};
const playerLevel = ref(levelFor(0));
const dismissLoss = async () => { const noticeOnly = lossScreen.value && lossScreen.value.noticeOnly; lossScreen.value = null; if (noticeOnly) { try { localStorage.setItem(`streakLostSeen_${userId.value}_${localDateStr()}`, '1'); } catch (e) { /* ignore */ } return; } try { await clearLossPending(userId.value); } catch (e) { /* retry next open */ } };
// ---- Morning report: first open after 8 AM local, once per day ----
const morningRecap = ref(null);
const maybeShowMorningReport = async () => {
  if (!userId.value) return;
  const now = new Date(); const today = localDateStr(now);
  const k = `morningReport_${userId.value}`;
  try { if (!reportDue(today, now.getHours(), localStorage.getItem(k))) return; } catch (e) { return; }
  try {
    const yName = days[new Date(`${prevDay(today)}T12:00:00`).getDay()].day;
    const tName = days[now.getDay()].day;
    const [sd, y, t] = await Promise.all([getDoc(doc(db, 'streaks', userId.value)), loadDayTasks(userId.value, yName), loadDayTasks(userId.value, tName)]);
    morningRecap.value = buildRecap({ today, streakDoc: sd.exists() ? sd.data() : {}, yesterdayTasks: y, todayTasks: t, min: DAILY_STREAK_MIN, now });
    localStorage.setItem(k, today);
  } catch (e) { console.error('Morning report failed:', e); }
};
let disciplineTimer = null;
const startDiscipline = async () => {
  try { disciplineSettings.value = await loadDisciplineSettings(userId.value); } catch (e) { return; }
  await runDiscipline();
  if (!disciplineTimer) disciplineTimer = setInterval(runDiscipline, 60 * 1000);
};
onBeforeUnmount(() => { if (disciplineTimer) clearInterval(disciplineTimer); });
const offDates = ref([]); // holiday mode: planned days off (streaks/{uid}.offDates)
const offToday = computed(() => isOffDay(offDates.value, localDateStr()));
const applyStreakState = (st) => {
  const ev = evaluateStreak(st, localDateStr(), streakGap());
  streak.value = ev.streak; bestStreak.value = ev.bestStreak; lastCompletionDate.value = ev.lastCompletionDate;
  streakStatus.value = ev.status; streakProgress.value = ev.progress; streakFreezes.value = ev.freezeBank || 0;
  offDates.value = Array.isArray(st && st.offDates) ? st.offDates : [];
  try { localStorage.setItem(`streakCache_${userId.value}`, JSON.stringify(st)); } catch (e) { /* cache only */ }
};
// Automatic streak recheck (B41): runs when the gate clears, today's tasks change, on a timer, on resume /
// visibility, not only on the next task tap. Today's finished tasks count the same way the daily progress does.
// B43: past the deadline the recheck still counts work completed before it (endMs), so the gate ignores "missed today"
// there; a tap after the deadline still goes through streakGateNow() and never counts.
const recheckWindow = (today, now = new Date()) => {
  const s = disciplineSettings.value;
  if (!s || !s.enabled) return { gate: streakGateNow(), endMs: null };
  const dl = deadlineAt(today, s.deadline).getTime();
  if (now.getTime() < dl) return { gate: streakGateNow(), endMs: null };
  return { gate: streakGate(s, { bossSet: discState.value.bossDate === today, bossCleared: discState.value.bossClearedDate === today }), endMs: dl };
};
let recheckBusy = false; let recheckAgain = false;
const recheckStreak = async (why = '') => {
  if (!userId.value || !isViewingToday.value) return false;
  if (recheckBusy) { recheckAgain = true; return false; }
  recheckBusy = true;
  try {
    if (['timer', 'visible', 'resume'].includes(why)) { try { discState.value = await loadDisciplineState(userId.value); } catch (e) { /* keep the last known gate */ } } // boss cleared on another device
    const today = localDateStr(); const gap = streakGap(); const { gate, endMs } = recheckWindow(today);
    const tasks = (selectedDayRoutine.value || []).filter((t) => t && isTaskVisibleOn(t, today));
    const finished = todayDoneKeys(tasks, taskKey);
    const late = new Set(endMs == null ? [] : tasks.filter((t) => { const at = t && t.completedAt ? Date.parse(t.completedAt) : NaN; return Number.isFinite(at) && at > endMs; }).map((t) => taskKey(t)).filter(Boolean));
    const onList = new Set(tasks.map((t) => taskKey(t)).filter(Boolean));
    const ref0 = doc(db, 'streaks', userId.value);
    const prevStreak = streak.value;
    const next = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref0); const cur = snap.exists() ? snap.data() : null;
      const prev = new Set(cur && cur.dayDate === today && Array.isArray(cur.dayDone) ? cur.dayDone : []);
      const keys = finished.filter((k) => !late.has(k) || prev.has(k));
      const drop = [...onList].filter((k) => !finished.includes(k));
      const n = recheckDay(cur, today, { keys, drop, gate }, gap);
      if (!recheckChanges(cur, n, today)) return null;
      tx.set(ref0, { ...n, updatedAt: serverTimestamp() }, { merge: true });
      return n;
    });
    if (next) { applyStreakState(next); if (streak.value > prevStreak) window.dispatchEvent(new window.CustomEvent('cn:streak-recheck', { detail: { why, streak: streak.value } })); }
    return !!next;
  } catch (e) { console.error('streak recheck failed:', e && e.message); return false; }
  finally { recheckBusy = false; if (recheckAgain) { recheckAgain = false; setTimeout(() => recheckStreak('again'), 50); } }
};
let recheckTimer = null; const scheduleRecheck = (why) => { clearTimeout(recheckTimer); recheckTimer = setTimeout(() => recheckStreak(why), 400); };
const STREAK_RECHECK_MS = 45000; // periodic recheck while the app is open
// Called when a task on today's tab is (un)completed; counts distinct non-pending tasks toward DAILY_STREAK_MIN.
const updateStreakOnCompletion = async (task) => {
  if (!userId.value || !task) return;
  if (!isTaskVisibleOn(task, localDateStr())) return; // scheduled task before its week: never counts (central visibility check)
  const streakDocRef = doc(db, 'streaks', userId.value);
  try {
    // Transaction: two quick toggles (or two devices) can no longer read the same doc and overwrite each other's update.
    const toggle = { key: taskKey(task), completed: !!task.completed, pending: task.status === 'pending', gate: streakGateNow() };
    const today = localDateStr(), gap = streakGap();
    const next = await runTransaction(db, async (tx) => {
      const snap = await tx.get(streakDocRef);
      const n = applyTaskToggle(snap.exists() ? snap.data() : null, today, toggle, gap);
      tx.set(streakDocRef, { ...n, updatedAt: serverTimestamp() }, { merge: true });
      return n;
    });
    const prevStreak = streak.value, prevProg = streakProgress.value;
    applyStreakState(next);
    // streak music (respects the Sounds toggle inside playSound): fanfare when the streak is hit / goes up, else a rising step 1→5
    if (task.completed) {
      if (streak.value > prevStreak) { /* the Daily progress card plays the kill-streak charge + impact */ } else if (prevProg < DAILY_STREAK_MIN && streakProgress.value >= DAILY_STREAK_MIN) playSound('streakHit');
      else if (streakProgress.value > prevProg && streakProgress.value <= DAILY_STREAK_MIN) playSound('streakStep', { step: streakProgress.value, of: DAILY_STREAK_MIN });
    }
    if (task.completed) bossReact(streak.value > prevStreak || (prevProg < DAILY_STREAK_MIN && streakProgress.value >= DAILY_STREAK_MIN) ? 'streak' : 'done', task.title);
    recordMonthlyToggle(userId.value, localDateStr(), { key: taskKey(task), completed: !!task.completed, pending: task.status === 'pending' }, next.bestStreak)
      .then(() => loadDisciplineState(userId.value)).then((st) => { discState.value = st; checkProgression(st); })
      .catch((e) => console.error('Monthly stats update failed:', e));
    checkForBadges();
    updateMotivationalMessage();
  } catch (error) {
    console.error("❌ Error in updateStreakOnCompletion:", error);
  }
};



const closeFullScreenAnimation = () => {
  showFullScreenAnimation.value = false;
  fetchSelectedDayRoutine()
};


onMounted(() => {
  const todayIndex = new Date().getDay();
  if (todayIndex !== -1) {
    selectedDayIndex.value = todayIndex;
    updateRoutine();
    fetchSelectedDayRoutine();
  }
});
onMounted(() => {
  const todayIndex = new Date().getDay();
  if (todayIndex !== -1) {
    selectedDayIndex.value = todayIndex;
  }
});
onAuthStateChanged(auth, async(user) => {
  if (user) {
    userId.value = user.uid; // Set user ID when the user logs in
    linkPushUser(user.uid); // OneSignal external_id = uid, so server-side 'self' pushes reach only this user
    console.log('User ID:', userId.value);
    await loadDaySession();
    // Fetch tasks and streak after user ID is set
    fetchStreakOnLoad(); // Ensure this runs after userId is set
    startDiscipline();
    maybeShowMorningReport();
    awardFinishedMonth(user.uid, prevMonthKey(monthKey(localDateStr()))).catch(() => {}); // month-end badges for last month

    const todayIndex = new Date().getDay();
    if (todayIndex !== -1) {
      selectedDayIndex.value = todayIndex;
      await runScheduledMaterialization(); // add due scheduled tasks to today before the list is fetched
      fetchSelectedDayRoutine(); // Fetch tasks for the current day
    }
  } else {
    userId.value = null; // Clear user ID when the user logs out
    selectedDayRoutine.value = []; // Clear tasks when no user is logged in
  }
});

const userId = ref(null);
watch(userId, (uid) => { if (uid) loadTaskCategory(uid); }, { immediate: true });

// ─── Scheduled tasks (field scheduledTasks on users/{uid}; see utils/scheduling.js) ───
const scheduledList = ref([]);
const scheduledError = ref('');
const todayStr = ref(getTodayId());
const futureScheduled = computed(() => futureOf(scheduledList.value, todayStr.value));
// Tabs need real dates (data.json days have empty `date`); recomputed when todayStr rolls over.
const tabDays = computed(() => { void todayStr.value; return withWeekDates(days); });
const scheduledCounts = computed(() => countsByDate(scheduledList.value, todayStr.value));

let materializing = false;
const runScheduledMaterialization = async () => {
  if (!userId.value || materializing) return;
  materializing = true;
  try {
    todayStr.value = getTodayId();
    const todayName = days[new Date().getDay()]?.day;
    if (!todayName) return;
    const res = await materializeDueForToday(userId.value, todayName, todayStr.value, (ds) => days[new Date(`${ds}T12:00:00`).getDay()]?.day);
    scheduledList.value = res.scheduled;
    scheduledError.value = '';
    return res.added;
  } catch (e) {
    console.error('Scheduled tasks unavailable (check Firestore rules for users/{uid}):', e);
    scheduledError.value = 'Scheduled tasks could not be loaded. Check your connection and try again.';
  } finally { materializing = false; }
};
const afterMaterialize = async () => {
  const added = await runScheduledMaterialization();
  if (added && selectedDayIndex.value === new Date().getDay()) await fetchSelectedDayRoutine();
};
watch(selectedDayIndex, () => { if (userId.value && dueOf(scheduledList.value, getTodayId()).length) afterMaterialize(); });
// Live cross-device sync: another device's change to the selected day shows here without a reload.
// Only server-confirmed snapshots are applied (never our own pending writes); stale-week resets stay with fetchSelectedDayRoutine.
let dayUnsub = null;
const watchSelectedDay = () => {
  if (dayUnsub) { dayUnsub(); dayUnsub = null; }
  if (!userId.value || selectedDayIndex.value === -1) return;
  const idx = selectedDayIndex.value; const dayName = days[idx]?.day; if (!dayName) return;
  dayUnsub = onSnapshot(doc(db, 'weeklyRoutines', `${userId.value}_${dayName}`), (snap) => {
    if (snap.metadata.hasPendingWrites || snap.metadata.fromCache || idx !== selectedDayIndex.value || !snap.exists()) return;
    if (dayWriteHold.size) return; // a delete is still settling: do not put a task back or replace a different one
    const tasks = clearExpiredTimers(withSavedTimer(snap.data().tasks || []), Date.now());
    if (tasks.some((t) => isStaleCompletion(t, idx))) return;
    const next = tasksFromSnapshot(selectedDayRoutine.value || [], withSavedTimer(visibleTasks(tasks)), dayWriteHold.size > 0);
    if (JSON.stringify(next) !== JSON.stringify(selectedDayRoutine.value || [])) selectedDayRoutine.value = next;
  }, () => {});
};
watch([userId, selectedDayIndex], watchSelectedDay);
onMounted(watchSelectedDay);
onBeforeUnmount(() => { if (dayUnsub) dayUnsub(); dayUnsub = null; });

const onVisible = () => { if (document.visibilityState === 'visible' && userId.value && getTodayId() !== todayStr.value) { afterMaterialize(); checkStreakOnCompletion(); } };
onMounted(() => document.addEventListener('visibilitychange', onVisible));
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible));

const submitScheduledTask = async () => {
  if (blockIfShut()) return false;
  const nt = newTask.value; const sc = nt.sched;
  const bad = validateSchedule(sc, getTodayId());
  if (bad) { error.value = bad; return false; }
  const labels = labelsForBucket(activeTaskCategory.value, typeof nt.labels === 'string' ? nt.labels.split(',').map(l => l.trim()).filter(Boolean) : (nt.labels || []));
  const fields = {
    title: nt.title, important: false, visibility: 'public', anonymous: !!nt.anonymous, time: '', priority: nt.priority, labels, notes: nt.notes, userId: userId.value,
    status: nt.status || 'todo', pendingOn: nt.status === 'pending' ? (nt.pendingOn || '').trim() : '', dueDate: nt.dueDate || '', startTime: nt.startTime || '',
    estimateMin: Number(nt.estimateMin) || 0, nextAction: (nt.nextAction || '').trim(),
  };
  Object.assign(fields, estimateFor(fields)); // scheduled / recurring copies carry the estimate too
  Object.assign(fields, extrasFromForm(nt)); // B44: category, extra reminders, place + travel
  const entry = sc.repeat !== 'never'
    ? buildRecurringTemplate({ ...fields, scheduledTime: sc.time, remindAt: sc.remindAt || '' }, sc.date, { freq: sc.repeat, days: sc.days, dayOfMonth: sc.dayOfMonth, until: sc.until, everyDays: sc.everyDays, timesPerWeek: sc.timesPerWeek })
    : buildScheduledEntry(fields, sc.date, sc.time);
  if (!entry) { error.value = 'Could not schedule this task.'; return false; }
  try {
    scheduledList.value = await mutateScheduled(userId.value, (l) => [...l, entry]);
    await afterMaterialize(); // today's date (or today's occurrence) shows up right away, including during a lock-in
    newTask.value = blankTask();
    capWarning.value = false; capOverride.value = false;
    closeModal();
    error.value = '';
    noteTaskCreated(!proNow.value); // every 3rd task creation -> full-screen ad (free users)
    return true;
  } catch (e) {
    console.error('Error scheduling task:', e);
    error.value = 'Could not save the scheduled task (permissions?). Nothing was changed.';
    return false;
  }
};

// Task details: Schedule switch / Repeat for an existing task (scope 'this' | 'future' for occurrences of a series).
const schedEditError = ref('');
const selectedDayDate = computed(() => tabDays.value[selectedDayIndex.value]?.date || getTodayId());
// Legacy repeating tasks (per-day copies) have no template: show their days in the picker so the sheet and the 🔁 icon agree.
const detailSchedule = computed(() => {
  const t = taskDetail.value;
  if (t && !t.templateId && legacyRepeating(t)) { const p = legacyPattern(t); return { on: true, date: selectedDayDate.value, time: /^\d\d:\d\d$/.test(t.time || '') ? t.time : '', repeat: p.repeat, days: p.days, dayOfMonth: '', until: '' }; }
  return scheduleOfTask(t, scheduledList.value, selectedDayDate.value);
});
// Shared by the details sheet and the card's 🔁 toggle. Throws on failure (callers roll back / report).
// A legacy repeating task (per-day copies, repeatDays) is first reduced to today's copy so the two models never both apply.
const applyScheduleToTask = async (task, sched, scope, extra = null) => {
  const key = taskKey(task);
  const dayName = days[selectedDayIndex.value].day;
  if (legacyRepeating(task) && !task.templateId) await setTaskRepeat(task, [], { quiet: true, lastRepeat: legacyPattern(task) });
  let res = null;
  scheduledList.value = await mutateScheduled(userId.value, (l) => { res = applyTaskSchedule({ list: l, task, sched, scope, dayDate: selectedDayDate.value }); return res.error ? l : res.list; });
  if (res.error) return res;
  if (res.task && extra) res.task = { ...res.task, ...extra };
  const next = await commitDayTasks(userId.value, dayName, (live) => (res.task ? live.map((t) => (taskKey(t) === key ? { ...t, ...res.task, createdAt: t.createdAt, points: t.points } : t)) : markTaskRemoved(live, (t) => taskKey(t) === key)));
  selectedDayRoutine.value = visibleTasks(next);
  cancelTaskNotifications(task);
  await afterMaterialize();
  resyncNotifications();
  return res;
};
const saveTaskSchedule = async ({ sched, scope }) => {
  schedEditError.value = '';
  if (blockIfLocked() || blockIfShut() || !userId.value) return;
  try {
    const res = await applyScheduleToTask(taskDetail.value, sched, scope);
    if (res.error) { schedEditError.value = res.error; return; }
    if (res.task) taskDetail.value = res.task; else closeTaskDetailModal();
  } catch (e) { console.error('schedule edit', e); schedEditError.value = 'Could not save the schedule.'; }
};

// ── 🔁 one-tap repeat toggle on task cards (utils/repeatToggle.js) ──
// Optimistic: the icon flips at once (repeatPending), then the write; failure rolls the icon back and shows a toast.
const repeatPending = reactive({});
const repeatToast = ref(null); let repeatToastTimer = null;
const noteToast = ref(null); let noteToastTimer = null; // generic one-line toast (Siri adds, templates, day plan)
const showNoteToast = (text, { error = false, actions = null } = {}) => { if (error) sfx('error'); clearTimeout(noteToastTimer); noteToast.value = { text, error, actions, id: Date.now() }; noteToastTimer = setTimeout(() => { noteToast.value = null; }, error ? 6000 : actions ? 9000 : 4000); };
const showRepeatToast = (text, { undo = null, error = false } = {}) => {
  clearTimeout(repeatToastTimer);
  repeatToast.value = { text, undo, error, id: Date.now() };
  repeatToastTimer = setTimeout(() => { repeatToast.value = null; }, error ? 6000 : 5000);
};
// ── Routine: compact checklist row + weekly dots (utils/routine.js); Skip today (⋯ menu / edit chips) ──
const routineItems = computed(() => routineToday(scheduledList.value, isViewingToday.value ? selectedDayRoutine.value : [], todayStr.value));
const routineWeekStats = computed(() => routineWeek(scheduledList.value, todayStr.value));
// B39 mood check-in (optional, one tap each) -> users/{uid}/dailyCheckins/{today}. Loaded once per user+day; a failed save keeps the tap locally.
const checkin = ref({});
let checkinKey = '';
const loadCheckin = async () => {
  const path = checkinPath(userId.value, getTodayId()); const key = path ? path.join('/') : '';
  if (!path || key === checkinKey) return; checkinKey = key; checkin.value = {};
  try { const snap = await getDoc(doc(db, ...path)); if (snap.exists() && checkinKey === key) checkin.value = cleanCheckin(snap.data()); } catch (e) { console.warn('checkin load', e); }
};
const saveCheckin = async (kind, value) => {
  if (!gatePro(_proRouter, 'checkin')) return;
  const date = getTodayId(); const patch = checkinPatch(checkin.value, kind, value, date); const path = checkinPath(userId.value, date);
  if (!patch || !path) return;
  checkin.value = { ...checkin.value, ...patch };
  try { await setDoc(doc(db, ...path), { ...patch, at: serverTimestamp() }, { merge: true }); } catch (e) { console.warn('checkin save', e); }
};
watch(userId, () => { loadCheckin(); }, { immediate: true });
const toggleRoutineTask = (task) => { const i = realIndex(task); if (i >= 0) toggleTaskCompletion(i); };
const skipTaskToday = async (task) => {
  if (!userId.value || !task || blockIfLocked() || blockIfShut()) return;
  const today = getTodayId(); const dayName = days[selectedDayIndex.value].day;
  const before = scheduledList.value.filter((e) => e.id === task.templateId || e.templateId === task.templateId).map((e) => ({ ...e }));
  try {
    scheduledList.value = await mutateScheduled(userId.value, (l) => skipRoutineToday(l, task, today));
    await commitDayTasks(userId.value, dayName, (tasks) => markTaskRemoved(tasks, (t) => sameTask(t, task)));
    selectedDayRoutine.value = selectedDayRoutine.value.filter((t) => !sameTask(t, task));
    cancelTaskNotifications(task); resyncNotifications();
  } catch (e) { console.error('skip today', e); showRepeatToast('Could not skip — try again.', { error: true }); return; }
  showRepeatToast('Skipped today · series continues', { undo: async () => {
    try {
      const ids = new Set(before.map((e) => e.id));
      scheduledList.value = await mutateScheduled(userId.value, (l) => [...l.filter((e) => !ids.has(e.id) && e.templateId !== task.templateId), ...before]);
      await mutateDay(dayName, (tasks) => (tasks.some((t) => sameTask(t, task)) ? tasks : [...tasks, task]));
      if (!selectedDayRoutine.value.some((t) => sameTask(t, task))) selectedDayRoutine.value = [...selectedDayRoutine.value, task];
      resyncNotifications();
    } catch (e) { console.error('undo skip', e); showRepeatToast('Could not undo.', { error: true }); }
  } });
};
const repeatStateOf = (t) => {
  const st = repeatState(t, scheduledList.value, todayStr.value);
  const k = t && taskKey(t);
  return k && k in repeatPending ? { ...st, on: repeatPending[k], pending: true } : st;
};
const findTaskByKey = (k) => (selectedDayRoutine.value || []).find((t) => taskKey(t) === k);
const toggleTaskRepeat = async (task, { fromUndo = false } = {}) => {
  if (!userId.value || !task) return;
  if (blockIfLocked() || blockIfShut()) return;
  const key = taskKey(task);
  if (key in repeatPending) return; // one change at a time per task
  const st = repeatState(task, scheduledList.value, todayStr.value);
  const dayDate = selectedDayDate.value;
  lightHaptic();
  repeatPending[key] = !st.on;
  try {
    if (st.on) {
      const last = patternOf(task, scheduledList.value, todayStr.value);
      if (st.model === 'legacy') await setTaskRepeat(task, [], { quiet: true, lastRepeat: last });
      else { const res = await applyScheduleToTask(task, offSchedule(dayDate), 'future', last ? { lastRepeat: last } : null); if (res.error) throw new Error(res.error); }
      if (!fromUndo) showRepeatToast('Repeat off · today’s task stays', { undo: () => { const t = findTaskByKey(key); if (t) toggleTaskRepeat(t, { fromUndo: true }); } });
    } else {
      const sched = onSchedule(task, dayDate);
      const res = await applyScheduleToTask(task, sched, 'future');
      if (res.error) throw new Error(res.error);
      if (!fromUndo) showRepeatToast(toastFor(true, sched), { undo: () => { const t = findTaskByKey(key) || (selectedDayRoutine.value || []).find((x) => x.title === task.title && x.templateId); if (t) toggleTaskRepeat(t, { fromUndo: true }); } });
    }
  } catch (e) {
    console.error('repeat toggle', e);
    showRepeatToast(isLockError(e) ? e.message : 'Couldn’t change the repeat. Check your connection and try again.', { error: true });
  } finally { delete repeatPending[key]; }
};
const editScheduledEntry = async ({ id, fields, sched, scope }) => {
  if (!userId.value) return;
  const bad = validateSchedule(sched, sched.repeat === 'never' ? getTodayId() : null); if (bad) { scheduledError.value = bad; return; }
  try { scheduledList.value = await mutateScheduled(userId.value, (l) => editEntry(l, id, fields || {}, sched, scope, getTodayId())); await afterMaterialize(); resyncNotifications(); }
  catch (e) { console.error(e); scheduledError.value = 'Could not update the scheduled task. Check your connection and try again.'; }
};

// Reminders for scheduled/recurring tasks: rebuilt from scratch after any change (capped, see utils/schedNotify.js).
let notifTimer = null;
const resyncNotifications = () => {
  clearTimeout(notifTimer);
  notifTimer = setTimeout(async () => {
    if (!userId.value) return;
    const todayName = days[new Date().getDay()]?.day;
    const todayTasks = selectedDayIndex.value === new Date().getDay() ? selectedDayRoutine.value : await loadDayTasks(userId.value, todayName).catch(() => []);
    await syncScheduledNotifications({ list: scheduledList.value, todayTasks, todayStr: getTodayId() });
  }, 600);
};
// Notification sound follows the robot-voice toggle (utils/notifSound.js): re-plan pending scheduled alerts so they pick up
// the new sound, and mirror it to userSettings/{uid}.notifVoice so server pushes (daily-report / manager-pal) match.
watch([voMuted, userId], ([m, u], prev) => {
  if (!u) return;
  const mark = `${u}:${m ? 0 : 1}`;
  try { if (localStorage.getItem('cn.notifVoiceSynced') !== mark) setDoc(doc(db, 'userSettings', u), { notifVoice: !m }, { merge: true }).then(() => { try { localStorage.setItem('cn.notifVoiceSynced', mark); } catch (e) { /* */ } }).catch(() => {}); } catch (e) { /* storage off */ }
  if (prev && prev[1] === u && prev[0] !== m) resyncNotifications();
}, { immediate: true });

// Editor: move an existing one-time task from today's list to a future date.
const scheduleExistingTask = async (index, task, { date, time }) => {
  if (blockIfLocked()) return;
  if (!userId.value || !isValidDate(date) || date <= getTodayId()) { showNoteToast('Pick a date after today.', { error: true }); return; }
  const entry = buildScheduledEntry({ ...task, userId: userId.value }, date, time);
  if (!entry) return;
  try {
    scheduledList.value = await mutateScheduled(userId.value, (l) => [...l, entry]); // saved first, so a failure never loses the task
    const dayName = days[selectedDayIndex.value].day;
    const key = taskKey(task);
    await commitDayTasks(userId.value, dayName, (live) => markTaskRemoved(live, (t) => taskKey(t) === key));
    selectedDayRoutine.value = selectedDayRoutine.value.filter((t) => taskKey(t) !== key);
  } catch (e) {
    console.error('Error scheduling task:', e);
    showNoteToast(writeFailureMessage(e, task && task.title, 'save'), { error: true });
  }
};

const moveScheduledToToday = async (id) => {
  if (!userId.value) return;
  try {
    scheduledList.value = await mutateScheduled(userId.value, (l) => rescheduleEntry(l, id, getTodayId(), ''));
    await afterMaterialize();
  } catch (e) { console.error(e); scheduledError.value = 'Could not move the task to today. Check your connection and try again.'; }
};
const updateScheduledDate = async ({ id, date, time }) => {
  if (!userId.value) return;
  if (!isValidDate(date) || date < getTodayId()) { scheduledError.value = 'Pick today or a later date.'; return; } // was a silent no-op
  scheduledError.value = '';
  try { scheduledList.value = await mutateScheduled(userId.value, (l) => rescheduleEntry(l, id, date, time)); if (date <= getTodayId()) await afterMaterialize(); }
  catch (e) { console.error(e); scheduledError.value = 'Could not change the date. Check your connection and try again.'; }
};
const deleteScheduled = async (id) => {
  if (!userId.value) return;
  const e = scheduledList.value.find((x) => x.id === id);
  let scope = 'this';
  if (e?.templateId) { if (!confirm('Delete this repeating task?')) return; scope = confirm('OK = this and all future occurrences\nCancel = only this one') ? 'future' : 'this'; }
  else if (!confirm(e?.recurrence ? 'Delete this whole repeating series?' : 'Delete this scheduled task?')) return;
  try { scheduledList.value = await mutateScheduled(userId.value, (l) => deleteEntry(l, id, scope)); }
  catch (e) { console.error(e); scheduledError.value = 'Could not delete the task. Check your connection and try again.'; }
};

const addNewTask = async () => {
  if (blockIfShut()) return false;
  if (!userId.value) {
    error.value = 'You must be logged in to add a task';
    return false;
  }

  if (newTask.value.title.trim() === '') {
    error.value = 'Task name cannot be empty';
    return false;
  }

  // A one-time task with a future due date belongs to that date, not to today's day doc (route it through the scheduler),
  // unless that date is the day tab being viewed: adding from another day's tab saves a normal card in that day's list (stale leftovers are hidden by isStaleOnTab).
  // A past due date is clamped to today (it would otherwise land on a date that never comes again).
  if (isValidDate(newTask.value.dueDate) && newTask.value.dueDate < getTodayId()) newTask.value = { ...newTask.value, dueDate: '' };
  { const fut = !newTask.value.sched?.on && newTask.value.type !== 'recurring' && !(newTask.value.selectedDays || []).length ? deferTo(newTask.value.dueDate) : '';
    if (fut) newTask.value = { ...newTask.value, sched: { ...blankSchedule(fut), on: true, date: fut, time: newTask.value.startTime || '' } }; }
  limitHit.value = null;
  try {
    if (!(await dailyLimitGate((newTask.value.sched?.on && newTask.value.sched.repeat === 'never' && newTask.value.sched.date) || getTodayId()))) {
      const l = limitHit.value;
      if (l && l.pro) { limitHit.value = null; } // Pro has no daily cap; never block or mention one
      else {
        if (!agentAdd.value) { goUpgradeForLimit(); return false; } // free user over the daily limit: open the paywall instead of an error
        error.value = `Daily limit reached: free accounts can add ${l.limit} tasks per day.`;
        return false;
      }
    }
  } catch (e) { console.error('limit check', e); error.value = 'Could not check your daily task limit, try again.'; return false; }

  // Scheduled-for-later tasks go to their own doc and do not count toward today's cap.
  if (newTask.value.sched?.on) { return await submitScheduledTask(); }

  if (isCapBlocked()) return false;

  if (addsToToday()) {
    const gate = canAddTask(selectedDayRoutine.value, newTask.value, strictOn.value);
    if (!gate.ok) { error.value = `${gate.message} (High-priority tasks are still allowed.)`; return false; }
  }

  if (selectedDayIndex.value < 0 || !days[selectedDayIndex.value]) { error.value = 'Still loading your week, try again in a moment'; return false; }

  const selectedDays =
      newTask.value.selectedDays.length > 0
          ? newTask.value.selectedDays
          : [days[selectedDayIndex.value]];

  // Locked-in plan (before the countdown): adding past the minimum just works, up to the overload cap for the chosen hours.
  // Past the cap the add is refused with a short message. The plan count is NOT bumped (Start needs min <= count <= max, not an exact match).
  if (selectedDays.some((d) => d.day === days[selectedDayIndex.value].day) && isToday(selectedDayIndex.value) && !isDayLocked(days[selectedDayIndex.value].day)) {
    const capMsg = planOverCap();
    if (capMsg) { error.value = capMsg; return false; }
  }

  const labels = labelsForBucket(activeTaskCategory.value, typeof newTask.value.labels === 'string'
          ? newTask.value.labels.split(',').map(label => label.trim()).filter(Boolean)
          : (newTask.value.labels || []));

  const task = {
    title: newTask.value.title.trim(),
    completed: false,
    important: false,
    anonymous: !!newTask.value.anonymous, // Anonymous for boss: managers/pals see it as 'Anonymous task' (name + notes hidden server-side)
    visibility: 'public', // Public = managers & pals can see it; 'private' = only you
    time: '', // fallback in case reminder isn't set
    priority: newTask.value.priority,
    labels: labels,
    notes: newTask.value.notes,
    userId: userId.value,
    type: newTask.value.type,
    createdAt: new Date().toISOString(),
    status: newTask.value.status || 'todo',
    pendingOn: newTask.value.status === 'pending' ? (newTask.value.pendingOn || '').trim() : '',
    dueDate: newTask.value.dueDate || '',
    forDate: isViewingToday.value ? getTodayId() : (viewTabDate.value || ''), // the tab's real date: a later week never shows it as a leftover
    startTime: newTask.value.startTime || '',
    estimateMin: Number(newTask.value.estimateMin) || 0,
    section: sectionForCreate({ start: newTask.value.startTime, section: newTask.value.section }), // Morning unless a time or the assistant says otherwise
    nextAction: (newTask.value.nextAction || '').trim()
  };
  Object.assign(task, extrasFromForm(newTask.value)); // B44: category, extra reminders, place + travel
  Object.assign(task, estimateFor(task)); // heuristic complexity / minutes / points (estimateMin stays as typed; the server re-locks at countdown start)
  { const ap = _clampPts(newTask.value.aiPoints); if (ap) { task.points = ap; task.pointsSource = 'ai'; const cx = _clampCx(newTask.value.aiComplexity); if (cx) task.complexity = cx; } } // assistant: Gemini-rated points

  // Parse datetime-local input if provided
  if (newTask.value.reminder?.datetime) {
    const dateObj = new Date(newTask.value.reminder.datetime);
    const date = localYMD(dateObj); // local date (UTC flipped 8PM+ reminders to the next day)
    const time = dateObj.toTimeString().slice(0, 5); // "HH:MM"

    task.time = time;
    task.reminder = {
      date,
      time,
      repeat: newTask.value.reminder.repeat || ''
    };
  }

  // Optimistic: show the task and close the modal right away, persist in the background, roll back on failure.
  // Append so existing slots keep createdAt and points. sortOrder places the card (default First) without shifting those slots.
  const position = parseInt(newTask.value.position, 10);
  const copyFor = (selectedDay) => {
    const dayIdx = days.findIndex((d) => d.day === selectedDay.day);
    const activeFrom = newTask.value.selectedDays.length > 0 && task.type === 'recurring' && dayIdx !== selectedDayIndex.value && dayIdx >= 0 ? activeFromForDay(dayIdx) : '';
    const row = activeFrom ? { ...task, activeFrom } : { ...task };
    return { ...row, sortOrder: (Number.isNaN(position) ? 1e6 : position) - 0.5 };
  };
  const insertAt = (list, copy) => appendTask(list, copy, (t) => taskKey(t) === taskKey(copy));
  const viewDay = days[selectedDayIndex.value].day;
  const key = taskKey(task);
  if (selectedDays.some((d) => d.day === viewDay)) selectedDayRoutine.value = insertAt(selectedDayRoutine.value || [], copyFor({ day: viewDay }));
  if (gateCache) gateCache.extra.push(task);
  pendingAdds.set(key, task);
  const hadReminder = !!task.reminder;
  const draft = { ...newTask.value, selectedDays: [...(newTask.value.selectedDays || [])], labels: newTask.value.labels, reminder: newTask.value.reminder ? { ...newTask.value.reminder } : newTask.value.reminder };
  newTask.value = blankTask();
  capWarning.value = false; capOverride.value = false;
  sfx('add');
  closeModal();
  error.value = '';
  lastAddPersist = trackWrite((async () => {
    try {
      // One day at a time, appended on the stored list. A front insert shifts every slot and the live rules reject it.
      // Append is idempotent for this task key, so a retry after a failed later day does not duplicate the days that saved.
      for (const d of selectedDays) {
        await commitDayTasks(userId.value, d.day, (live) => appendTask(live, copyFor(d), (t) => taskKey(t) === key));
      }
    } catch (e) {
      console.error('Error adding task:', e);
      selectedDayRoutine.value = (selectedDayRoutine.value || []).filter((t) => taskKey(t) !== key);
      pendingAdds.delete(key);
      if (gateCache) gateCache.extra = gateCache.extra.filter((t) => taskKey(t) !== key);
      error.value = writeFailureMessage(e, task.title, 'save');
      // Manual Add: put the typed task back. Voice review keeps its own row and must not also open the Add sheet.
      if (!voiceOpen.value) { newTask.value = draft; modalOpen.value = true; }
      return false;
    }
    try { if (hadReminder) await scheduleNotification(task, task.reminder); } catch (e) { console.error(e); }
    refineWithAi(task, selectedDays.map((d) => d.day), key); // background; keeps the local estimate when the AI is unavailable
    fetchUserName(userId.value).then((n) => n && sendNotificationToPlayer(n, 'created')).catch(() => {});
    noteTaskCreated(!proNow.value); // every 3rd task creation -> full-screen ad (free users)
    return true;
  })());
  return true;
};
let lastAddPersist = Promise.resolve(true);
// Server AI estimate for a task saved with an automatic (local) estimate. Pro + AI consent already given only (never prompts, never opens
// the paywall); any failure (offline, no server key, timeout, bad answer) silently keeps the local estimate. Locked days are left alone.
const refineWithAi = async (task, dayNames, key) => {
  try {
    if (!task || task.estimateSource !== 'local' || task.pointsSource === 'ai') return;
    const u = auth.currentUser;
    if (!u || !(rcProActive(u.uid) || isProUser(await loadUserDoc())) || !(await hasAiConsent())) return; // web Pro (users doc) or iOS RevenueCat
    const minutes = await requestAiEstimate(task, (t, input) => askAi(t, input));
    const patched = minutes ? withAiEstimate(task, minutes) : null;
    if (!patched) return;
    const fields = { minutes: patched.minutes, complexity: patched.complexity, points: patched.points, estimateSource: 'ai' };
    await Promise.all(dayNames.map((d) => mutateDay(d, (l) => l.map((t) => (taskKey(t) === key && t.estimateSource === 'local' ? { ...t, ...fields } : t)))));
    if (selectedDayRoutine.value) selectedDayRoutine.value = selectedDayRoutine.value.map((t) => (taskKey(t) === key && t.estimateSource === 'local' ? { ...t, ...fields } : t));
  } catch (e) { console.warn('AI estimate skipped:', e && e.message); }
};

// Repeat control on task cards: keep one copy of the task (same createdAt+title) on every chosen weekday.
// Copies keep the original createdAt, so making a task recurring never counts as a new task toward the daily limit.
const setTaskRepeat = async (task, dayNames, { quiet = false, lastRepeat = null } = {}) => {
  if (!userId.value || !task) return;
  if (isShutdown()) { if (quiet) throw Object.assign(new Error(shutMessage()), { code: 'locked' }); alert(shutMessage()); return; } // shutdown still blocks a repeat edit that rewrites every weekday
  // v2 occurrence (templateId): the legacy day popover must not add per-day copies on top of the series; edit the template instead
  if (task.templateId && !quiet) {
    const names = (dayNames || []).filter((d) => d !== days[selectedDayIndex.value].day);
    const sched = names.length ? { ...onSchedule({ ...task, lastRepeat: dayNames.length >= 7 ? { repeat: 'daily' } : { repeat: 'weekly', days: dayNames.map((d) => days.findIndex((x) => x.day === d)) } }, selectedDayDate.value) } : offSchedule(selectedDayDate.value);
    try { const res = await applyScheduleToTask(task, sched, 'future'); if (res.error) throw new Error(res.error); } catch (err) { console.error('repeat', err); showRepeatToast('Couldn’t change the repeat. Check your connection and try again.', { error: true }); }
    return; // handled via v2
  }
  const viewDay = days[selectedDayIndex.value].day;
  const want = new Set(dayNames && dayNames.length ? dayNames : [viewDay]);
  want.add(viewDay); // the card being edited stays where it is
  const recurring = want.size > 1;
  const key = taskKey(task);
  const prev = { type: task.type, repeatDays: task.repeatDays, lastRepeat: task.lastRepeat };
  const patch = { type: recurring ? 'recurring' : (task.type === 'recurring' ? 'one-time' : task.type || 'one-time'), repeatDays: recurring ? [...want] : [], ...(!recurring && (lastRepeat || legacyRepeating(task)) ? { lastRepeat: lastRepeat || legacyPattern(task) } : {}) };
  Object.assign(task, patch);
  selectedDayRoutine.value = [...selectedDayRoutine.value];
  try {
    // one transaction over all 7 day docs: the series is updated atomically (no half-applied repeat after a reload)
    await trackWrite(runTransaction(db, async (tx) => {
      const refs = days.map((d) => doc(db, 'weeklyRoutines', `${userId.value}_${d.day}`));
      const snaps = await Promise.all(refs.map((r) => tx.get(r)));
      snaps.forEach((snap, i) => {
        const d = days[i];
        const l = snap.exists() ? snap.data().tasks || [] : [];
        const has = l.some((t) => taskKey(t) === key);
        let next = l;
        if (!want.has(d.day)) { if (!has) return; next = l.filter((t) => taskKey(t) !== key); }
        else if (has) next = l.map((t) => (taskKey(t) === key ? { ...t, ...patch } : t));
        else {
          const af = i !== selectedDayIndex.value ? activeFromForDay(i) : '';
          const { timerActive, timerEnd, timerStart, timerStartedAt, timerEndTime, timerStoppedAt, timerDuration, timerRemaining, timerPausedAt, timerLockedMin, timerPomo, boss, ...base } = task; // a copy never inherits a running/stopped timer
          next = [...l, { ...base, ...patch, completed: false, completedAt: null, status: !base.status || base.status === 'done' ? 'todo' : base.status, activeFrom: af || '' }];
        }
        // legacy tasks carry no `status` (and UI copies can hold undefined fields): Firestore rejects undefined values client-side
        tx.set(refs[i], { tasks: next.map(dropUndefined), updatedAt: serverTimestamp() }, { merge: true });
      });
    }));
  } catch (e) {
    console.error('repeat', e); Object.assign(task, prev); selectedDayRoutine.value = [...selectedDayRoutine.value];
    if (quiet) throw e;
    showNoteToast('Could not update the repeat setting. Check your connection and try again.', { error: true });
  }
};



const speakDailyReport = async () => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = localYMD(yesterday);

  const docRef = doc(db, 'dailyReports', `${userId.value}_${yesterdayStr}`);
  const snapshot = await getDoc(docRef);

  let yesterdayCompleted = 0;
  let yesterdayTotal = 0;
  let streakGained = false;

  if (snapshot.exists()) {
    const data = snapshot.data();
    yesterdayCompleted = data.completedTasks;
    yesterdayTotal = data.totalTasks;
    streakGained = data.streakGained;
  }

  const todayTotal = selectedDayRoutine.value.length;

  const message = `Yesterday, you finished ${yesterdayCompleted} of ${yesterdayTotal} tasks.
    Today you've got ${todayTotal} task${todayTotal === 1 ? '' : 's'}.
    ${streakGained ? 'Great job, you earned a streak!' : "No streak yesterday, but today's a fresh chance."}`;

  speak(message);
};




const showDailyReportPopup = ref(false);
const lastSpokenDate = ref(localStorage.getItem("lastSpokenDate") || null);
onMounted(() => {
  const todayStr = localYMD();

  if (lastSpokenDate.value !== todayStr) {
    showDailyReportPopup.value = true; // show popup
  }
});
watch(selectedDayIndex, () => {
  const todayStr = localYMD();

  if (lastSpokenDate.value !== todayStr && isToday(selectedDayIndex.value)) {
    showDailyReportPopup.value = true;
  }
});

const userCredits = ref(0);
const playDailyReport = () => {
  speakDailyReport(); // Call your existing function
  const todayStr = localYMD();
  localStorage.setItem("lastSpokenDate", todayStr);
  lastSpokenDate.value = todayStr;
  showDailyReportPopup.value = false;
};
const dismissReportPopup = () => {
  const todayStr = localYMD();
  localStorage.setItem("lastSpokenDate", todayStr);
  lastSpokenDate.value = todayStr;
  showDailyReportPopup.value = false;
};

// Credits are paid currency: only the server (Stripe webhook / AI function) changes them now.
// Task-completion +10/-10 stays a local display value and is no longer written to users/{uid}.
const updateCreditsInFirestore = async () => {
  /* intentionally no client write (blocked by firestore.rules.tight) */
};

watch(userCredits, updateCreditsInFirestore);
// Personalized estimates: actual minutes per topic on users/{uid}.estHistory (last 20 per key, outliers ignored).
const recordEstimateActual = (task, actualMin) => {
  const key = topicKey(task.title); const before = estimateHistory();
  const next = recordActual(before, key, actualMin, chipValues(task).minutes);
  if (next === before || !userId.value) return;
  setEstimateHistory(next);
  updateDoc(doc(db, 'users', userId.value), { [`estHistory.${key}`]: next[key] }).catch(() => saveBossField({ estHistory: { [key]: next[key] } }));
};
const fetchUserCredits = async () => {
  if (!userId.value) return;

  const userDocRef = doc(db, 'users', userId.value);

  try {
    const userDocSnapshot = await getDoc(userDocRef);
    if (userDocSnapshot.exists()) {
      userCredits.value = userDocSnapshot.data().credits || 0;
      setEstimateHistory(userDocSnapshot.data().estHistory); // personalized estimates (utils/personalEstimate.js)
      console.log('User credits loaded:', userCredits.value);
    }
  } catch (error) {
    console.error('Error fetching user credits:', error);
  }
};

onMounted(fetchUserCredits);




const startEditingTask = (index) => {
  editingTask.value = index;
  const task = selectedDayRoutine.value[index];
  editedTask.value.title = task.title;
  editedTask.value.time = task.time;
  editedTask.value.priority = task.priority;
  editedTask.value.labels = task.labels.join(', ');
  editedTask.value.notes = task.notes;
};

const updateTask = async () => {
  if (!canPlanDay(days[selectedDayIndex.value]?.day)) { alert(shutMessage()); return; } // edits are allowed during the locked window; the post-day shutdown blocks them except on tomorrow's tab in the planning window
  if (editedTask.value.title.trim() === '') {
    error.value = 'Task name cannot be empty';
    return;
  }

  const index = editingTask.value;

  try {
    // Get the reference to the document containing the tasks for the selected day
    if (!userId.value) return;
    const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${days[selectedDayIndex.value].day}`); // storage is weeklyRoutines/{uid}_{Day} (the uid prefix was missing)

    // Fetch the document snapshot
    const selectedDayDocSnapshot = await getDoc(selectedDayDocRef);

    // Check if the document exists
    if (selectedDayDocSnapshot.exists()) {
      // Update the task in the array in memory
      selectedDayRoutine.value[index].title = editedTask.value.title.trim();
      selectedDayRoutine.value[index].time = formatTime(editedTask.value.time);
      selectedDayRoutine.value[index].priority = editedTask.value.priority;
      selectedDayRoutine.value[index].labels = editedTask.value.labels.split(',').map(label => label.trim());
      selectedDayRoutine.value[index].notes = editedTask.value.notes;

      // Update the tasks in the Firestore document
      await updateDoc(selectedDayDocRef, {
        tasks: selectedDayRoutine.value,
        updatedAt: serverTimestamp()
      });

      // Reset editingTask and editedTask
      editingTask.value = null;
      editedTask.value = {
        title: '',
        time: '',
        priority: 'low',
        labels: [],
        notes: ''
      };

      error.value = ''; // Reset error message
    }
  } catch (error) {
    console.error('Error updating task:', error);
  }
};

const filteredTasks = computed(() => {
  let tasksToFilter = selectedDayRoutine.value;

  if (searchQuery.value.trim()) {
    const query = searchQuery.value.trim().toLowerCase();
    return selectedDayRoutine.value.filter(task => {
      return task.title.toLowerCase().includes(query) ||
          task.time.toLowerCase().includes(query) ||
          task.priority.toLowerCase().includes(query) ||
          task.labels.some(label => label.toLowerCase().includes(query)) ||
          task.notes.toLowerCase().includes(query);
    });
  }
});


const fetchWontDoTasks = async () => {
  if (!userId.value || selectedDayIndex.value === -1) {
    console.warn("User ID or selected day is not set.");
    return;
  }

  try {
    const wontDoDocRef = doc(db, "wontDoTasks", `${userId.value}_${days[selectedDayIndex.value].day}`);
    const wontDoDocSnapshot = await getDoc(wontDoDocRef);

    if (wontDoDocSnapshot.exists()) {
      const data = wontDoDocSnapshot.data();
      wontDoTasks.value = data.tasks || [];
      console.log("Loaded 'Won't Do' tasks from Firestore:", wontDoTasks.value);
    } else {
      wontDoTasks.value = [];
      console.warn("No 'Won't Do' tasks found for this day.");
    }
  } catch (error) {
    console.error("Error fetching 'Won't Do' tasks:", error);
  }
};

watch(selectedDayIndex, async () => {
  await fetchWontDoTasks();
});
onMounted(async () => {
  const checkAuth = () => new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      userId.value = user ? user.uid : null;
      resolve();
      unsubscribe(); // Stop listening after auth state is detected
    });
  });

  await checkAuth(); // Wait until authentication is confirmed

  if (userId.value) {
    await fetchWontDoTasks(); // Fetch "Won't Do" tasks only if user is authenticated
  }
});

onMounted(fetchWontDoTasks);
watch(wontDoTasks, () => {
  console.log("Updated 'Won't Do' tasks:", wontDoTasks.value);
}, { deep: true });

// Reactive state for streak tracking
const streak = ref(0);
const lastCompletionDate = ref(null);
const bestStreak = ref(0);
const streakProgress = ref(0); // distinct non-pending tasks completed today
const streakStatus = ref('none'); // none | done | at-risk | broken
const streakFreezes = ref(0); // held freeze days (auto-cover a missed day)
const userSettingsStreakGap = ref(ALLOWED_GAP_DAYS); // allowed days between counted days (1 = no skips)
const unlockedBadges = ref([]);
const motivationalMessage = ref('');
// Always an array: day switches / failed loads can hand back undefined, and many consumers read .length/.filter.
const selectedDayRoutineRaw = ref([]);
const selectedDayRoutine = computed({
  get: () => (Array.isArray(selectedDayRoutineRaw.value) ? selectedDayRoutineRaw.value : []),
  set: (v) => { selectedDayRoutineRaw.value = Array.isArray(v) ? v : []; },
});
const timeStats = computed(() => computeTimeStats(daySession.value, selectedDayRoutine.value, wontDoTasks.value.length));
// Reactive calendar clock: "today" (index, days left, headings) re-evaluates at midnight, on tab focus and on visibility change.
const calendarNow = ref(Date.now());
const refreshCalendar = () => { calendarNow.value = Date.now(); };
let calendarTimer = null;
onMounted(() => {
  calendarTimer = setInterval(refreshCalendar, 30000);
  document.addEventListener('visibilitychange', refreshCalendar);
  window.addEventListener('focus', refreshCalendar);
});
onBeforeUnmount(() => {
  clearInterval(calendarTimer);
  document.removeEventListener('visibilitychange', refreshCalendar);
  window.removeEventListener('focus', refreshCalendar);
});
const todayIdx = computed(() => new Date(calendarNow.value).getDay());
const calculateCompletionPercentage = () => completionPercentage(bucketDayTasks.value, wontDoTasks.value.length, selectedDayIndex.value, todayIdx.value);
const daysLeftInYear = computed(() => daysLeftInYearFrom(new Date(calendarNow.value)));
const heroTitle = computed(() => heroTitleFor(selectedDayIndex.value, todayIdx.value));
// "Make today count." -> lead "Make today " + accent "count." (last word in the accent colour)
const heroTitleParts = computed(() => { const t = heroTitle.value || ''; const i = t.lastIndexOf(' '); return i < 0 ? { lead: '', accent: t } : { lead: t.slice(0, i + 1), accent: t.slice(i + 1) }; });
const upNextKey = computed(() => { const t = displayTasks.value.find((x) => !x.completed && x.status !== 'pending'); return t ? taskKey(t) : null; });
const showNotification = ref(false);


// Function to get the icon for the current streak day


// Function to get the icon based on the current streak



// Evaluate streak for today: resets to 0 only after a full calendar day without a completion.
const checkStreakOnCompletion = async () => {
  if (!userId.value) return;
  try {
    const streakDocRef = doc(db, 'streaks', userId.value);
    const snap = await getDoc(streakDocRef);
    if (!snap.exists()) { streakStatus.value = 'none'; return; }
    let data = snap.data();
    syncLockPenalties(data.lockPenalties);
    unlockedBadges.value = data.unlockedBadges || [];
    let ev = evaluateStreak(data, localDateStr(), streakGap());
    // B43: Discipline Mode, first open after midnight: yesterday may have qualified from work done elsewhere
    // (other device/widget) before its deadline. Credit it from stored tasks before declaring the streak broken.
    if (ev.status === 'broken' && data.streak) {
      try {
        const y = new Date(); y.setDate(y.getDate() - 1); const yd = localDateStr(y);
        const ds = await loadDisciplineSettings(userId.value);
        const dst = ds?.enabled ? await loadDisciplineState(userId.value) : null;
        if (dst && !(dst.lastSettled && dst.lastSettled >= yd) && await storedDayQualifies(userId.value, yd, ds, dst, data) && await creditDay(userId.value, yd)) {
          const again = await getDoc(streakDocRef); if (again.exists()) data = again.data();
          ev = evaluateStreak(data, localDateStr(), streakGap());
        }
      } catch (e) { /* fall through to the normal evaluation */ }
    }
    // Held freeze days (1 per 7 counted days in a row, max 2) auto-cover missed days so the streak holds.
    if (ev.status === 'broken' && data.streak) {
      const fz = applyFreezes(data, localDateStr(), streakGap());
      if (fz.used) {
        const { lastCompletionDate: lc, counted, freezeBank, frozenDates } = fz.state;
        await setDoc(streakDocRef, { lastCompletionDate: lc, counted, freezeBank, frozenDates, updatedAt: serverTimestamp() }, { merge: true });
        data = { ...data, lastCompletionDate: lc, counted, freezeBank, frozenDates };
        ev = evaluateStreak(data, localDateStr(), streakGap());
      }
    }
    // Legacy: earned streak freeze (7-day milestone) covers exactly one missed day.
    if (ev.status === 'broken' && data.streak && data.lastCompletionDate && dayDiff(data.lastCompletionDate, localDateStr()) === streakGap() + 1) {
      const y = new Date(); y.setDate(y.getDate() - 1);
      if (await tryFreeze(userId.value, data, [localDateStr(y)], rewardsFor(data.bestStreak || 0).freezes)) {
        ev = evaluateStreak({ ...data, lastCompletionDate: localDateStr(y) }, localDateStr(), streakGap());
      }
    }
    const { status, progress, min, ...st } = ev; // eslint-disable-line no-unused-vars
    if (ev.status === 'broken' && data.streak) {
      await setDoc(streakDocRef, { ...st, updatedAt: serverTimestamp() }, { merge: true });
      // Streak lost because a day didn't count (fewer than 5 tasks / no Start Day). No -50 here: that penalty belongs to Discipline Mode deadlines only.
      if (!lossScreen.value && !localStorage.getItem(`streakLostSeen_${userId.value}_${localDateStr()}`)) lossScreen.value = { lostStreak: capStreak(data.streak), penalty: 0, reason: lostReason(data, localDateStr()), noticeOnly: true };
    }
    else if ((data.bestStreak || 0) < ev.bestStreak) await setDoc(streakDocRef, { bestStreak: ev.bestStreak }, { merge: true });
    applyStreakState(st);
    updateMotivationalMessage();
  } catch (error) {
    console.error('Error updating streak:', error);
  }
};

// (legacy, not scheduled) old midnight reducer kept for reference
// Function to check tasks and reduce streak
const checkTasksAndReduceStreak = async () => {
  if (!userId.value) return;

  const now = new Date();
  const todayStr = localYMD(now); // Current date in YYYY-MM-DD format
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = localYMD(yesterday); // Yesterday's date

  try {
    const streakDocRef = doc(db, 'streaks', userId.value);
    const streakDocSnapshot = await getDoc(streakDocRef);

    if (streakDocSnapshot.exists()) {
      const data = streakDocSnapshot.data();
      lastCompletionDate.value = data.lastCompletionDate || null;
      streak.value = data.streak || 0;

      // Prevent multiple reductions in a single day
      if (lastCompletionDate.value === todayStr) {
        console.log("Streak already updated today, skipping check.");
        return;
      }

      const yesterdayTasksCompleted = await checkIfTasksCompleted(yesterdayStr);

      if (!yesterdayTasksCompleted) {
        streak.value = Math.max(streak.value - 1, 0);
        console.log("Streak reduced due to incomplete tasks on the previous day.");

        await updateDoc(streakDocRef, {
          streak: streak.value,
          lastCompletionDate: todayStr, // Update last checked date to today
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    console.error("Error reducing streak:", error);
  }
};

// Function to check if tasks were completed for a given date
const checkIfTasksCompleted = async (dateStr) => {
  const selectedDay = days.find(day => day.date === dateStr);
  if (!selectedDay) return false;

  const selectedDayDocRef = doc(db, "weeklyRoutines", `${userId.value}_${selectedDay.day}`);
  const selectedDayDocSnapshot = await getDoc(selectedDayDocRef);

  if (selectedDayDocSnapshot.exists()) {
    const tasks = selectedDayDocSnapshot.data().tasks || [];
    return tasks.every(task => task.completed); // Return true if all tasks were completed
  }

  return false;
};


// watch(currentDate, async () => {
//   const todayStr = new Date().toISOString().split('T')[0];
//
//   const streakDocRef = doc(db, 'streaks', userId.value);
//   const streakDocSnap = await getDoc(streakDocRef);
//
//   if (streakDocSnap.exists()) {
//     const data = streakDocSnap.data();
//     const lastChecked = data.lastCheckedDate;
//
//     if (lastChecked !== todayStr) {
//       await checkTasksAndReduceStreak(); // already defined
//       await updateDoc(streakDocRef, {
//         lastCheckedDate: todayStr,
//         updatedAt: serverTimestamp()
//       });
//     }
//   }
// });

// Run the check daily at midnight
const startDailyCheck = () => {
  const now = new Date();
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0); // Set to midnight

  const timeToMidnight = midnight.getTime() - now.getTime();

  setTimeout(() => {
    checkTasksAndReduceStreak(); // Run immediately at midnight
    setInterval(checkTasksAndReduceStreak, 24 * 60 * 60 * 1000); // Then run every 24 hours
  }, timeToMidnight);
};

// // Start the daily check when the component is mounted
// onMounted(() => {
//   startDailyCheck();
// });

const fetchStreakOnLoad = async () => {
  if (!userId.value) return;
  try { const c = JSON.parse(localStorage.getItem(`streakCache_${userId.value}`) || 'null'); if (c) applyStreakState(c); } catch (e) { /* ignore */ }
  await checkStreakOnCompletion();
};

const updateStreakInFirestore = async () => {
  if (!userId.value) return;

  const streakDocRef = doc(db, 'streaks', userId.value);

  try {
    await setDoc(streakDocRef, {
      unlockedBadges: unlockedBadges.value,
      updatedAt: serverTimestamp()
    }, { merge: true });
    console.log('Streak updated in Firestore:', streak.value);
  } catch (error) {
    console.error('Error updating streak in Firestore:', error);
  }
};



onMounted(() => {
  fetchStreakOnLoad(); // Fetch streak when the app is loaded
  const todayIndex = new Date().getDay();
  if (todayIndex !== -1) {
    selectedDayIndex.value = todayIndex;
    updateRoutine();
    fetchSelectedDayRoutine();
  }
});

// Function to update motivational message
const updateMotivationalMessage = () => {
  if (streak.value >= 7) {
    motivationalMessage.value = "You're on fire! Keep it up!";
  } else if (streak.value >= 3) {
    motivationalMessage.value = "Great job! You're building a habit!";
  } else if (streak.value >= 1) {
    motivationalMessage.value = "Good start! Keep going!";
  }
};

const checkForBadges = async () => {
  badges.forEach(async (badge) => {
    if (streak.value === badge.days && !unlockedBadges.value.some((b) => b.days === badge.days)) {
      unlockedBadges.value.push(badge);
      console.log(`Badge unlocked: ${badge.name}`);

      try {
        await updateStreakInFirestore(); // Save updated badges
      } catch (error) {
        console.error('Error updating unlocked badges:', error);
      }
    }
  });
};

// State for managing goals and popup visibility



const currentDayKey = localYMD(); // Format: YYYY-MM-DD
const pointsAccumulated = ref(0);
const totalPoints = computed(() => (selectedDayRoutine?.value || []).reduce((n, t) => n + chipValues(t).points, 0)); // real per-task points (AI / estimate)







// Call checkStreak when component is mounted
onMounted(() => {

  checkStreakOnCompletion();
});
const showBackground = ref(false);
const bgApi = useBackground();
const bgPrefs = bgApi.prefs;
// Weather must fit the picture (no rain/snow on sunny scenes): the saved choice is kept, but only a compatible one is shown.
const bgImg = computed(() => bgApi.shownImage.value); // 'auto' -> current time-of-day scene; a manual pick wins
const bgAnim = computed(() => effectiveAnim(bgImg.value, bgPrefs.anim));
const menuOpen = ref(false); // closed by default; closes on outside tap / Escape / route change
const heroMenuEl = ref(null);
const noticeCount = computed(() => {
  const boss = strictOn.value && !bossHidden.value && (bossLines.value.length || verdictScreen.value);
  return (boss ? 1 : 0) + (disciplineWarning.value && !boss ? 1 : 0) + (morningRecap.value && isViewingToday.value ? 1 : 0);
});
// Home overlays the shared top bar on the header illustration (see .home-v2 rules)
onMounted(() => document.body.classList.add('home-v2'));
onBeforeUnmount(() => document.body.classList.remove('home-v2'));
// Closing tap is swallowed so it doesn't also trigger whatever sits under the panel (e.g. the Add Task FAB).
const swallowClick = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
const onMenuOutside = (e) => {
  if (!(menuOpen.value && heroMenuEl.value && !heroMenuEl.value.contains(e.target))) return;
  menuOpen.value = false;
  document.addEventListener('click', swallowClick, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', swallowClick, true), 400);
};
const onMenuKey = (e) => { if (e.key === 'Escape') menuOpen.value = false; };
onMounted(() => { document.addEventListener('pointerdown', onMenuOutside, true); document.addEventListener('keydown', onMenuKey); });
onBeforeUnmount(() => { document.removeEventListener('pointerdown', onMenuOutside, true); document.removeEventListener('keydown', onMenuKey); });
const milestones = ref([
  { label: '0%', percent: 0, position: 0, icon: '🌱' },      // Seed planted
  { label: '25%', percent: 25, position: 25, icon: '🌿' },   // Sprouting leaves
  { label: '50%', percent: 50, position: 50, icon: '🌳' },   // Small tree
  { label: '75%', percent: 75, position: 75, icon: '🌲' },   // Mature tree
  { label: '100%', percent: 100, position: 100, icon: '🏔️' } // Fully grown tree at the peak
]);

const spinningTasks = ref([]);




watch(modalOpen, (isOpen) => {
  document.body.style.overflow = isOpen ? "hidden" : "";
});


// Function to check if a task is spinning
const isSpinning = (index) => {
  return spinningTasks.value[index] || false;
};

const completedTaskCount = computed(() => {
  return bucketDayTasks.value.filter(task => task.completed).length;
});
const listening = ref(false);
const voiceOpen = ref(false); // modal visibility (independent of whether recognition actually started)
const voiceError = ref('');
let recognition = null;
let pendingVoiceText = '';
let voiceCommitted = ''; // finished phrases of the current long dictation
let voiceFinishing = false; // Done tapped on the web flow: process the transcript on the next onend
let voiceSubmitting = false;
let voiceAddFailed = false; // the last spoken task was refused (limit, strict boss, save error): keep the message visible
const liveTranscript = ref('');
const voiceBlocked = voiceInputBlocked(); // iOS shell: WKWebView has no SpeechRecognition -> mic button hidden
const hideUgc = ugcHidden();
const nativeVoiceIn = nativeSpeechAvailable(); // iOS app: on-device SFSpeechRecognizer via the local ClingVoice plugin
let nativeStop = null;
const voiceCap = nativeVoiceIn ? 'native' : typeof window !== 'undefined' && !voiceBlocked ? voiceCapability(window, navigator) : 'none';
const voiceSupported = voiceCap !== 'none';
// Initialize SpeechRecognition only if supported (every property access stays inside this guard)
if (voiceSupported && !nativeVoiceIn) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SpeechRecognition();
  recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => { listening.value = true; if (!voiceAddFailed) voiceError.value = ''; }; // a mic auto-restart must not wipe a "could not add the task" message
  recognition.onerror = (event) => {
    console.error("Speech recognition error:", event.error);
    listening.value = false;
    if (event.error === 'aborted') return; // we stopped it ourselves (cancel / restart): not a failure
    if (event.error === 'no-speech' && voiceOpen.value && (voiceCommitted || pendingVoiceText)) return; // a pause mid-dictation: onend restarts
    voiceError.value = event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'Microphone access was blocked. Allow it in your browser settings and try again.'
      : event.error === 'no-speech' ? "Didn't catch anything. Try again."
      : 'Voice input failed (' + (event.error || 'unknown') + ').';
  };
  recognition.continuous = voiceCap !== 'partial'; // hands-free: keep listening across pauses (Chrome/Edge)
  recognition.onend = () => {
    listening.value = false;
    if (voiceFinishing || !voiceOpen.value) audioRestored('dictation'); // dictation over: focus music resumes unless the user paused it
    // iOS Safari often ends without flagging a result final: use what we heard instead of dropping it.
    // Long dictation: commit what was heard in this segment and keep listening until the user taps Done.
    if (pendingVoiceText.trim()) { voiceCommitted = `${voiceCommitted} ${pendingVoiceText.trim()}`.trim(); pendingVoiceText = ''; }
    if (voiceFinishing) { voiceFinishing = false; if (voiceOpen.value && voiceCommitted.trim()) saveSpoken(voiceCommitted); else if (voiceOpen.value) voiceError.value = "Didn't catch anything. Try again."; return; }
    // Hands-free: restart after each pause until the user taps Done (iOS ends after every utterance).
    if (voiceOpen.value && !voiceError.value && voiceSupported && !voiceItems.value.length && !voiceBusy.value) setTimeout(() => { if (voiceOpen.value && !listening.value) { try { recognition.start(); } catch (e) { /* still stopping */ } } }, 250);
  };
  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const r = event.results[i];
      if (r.isFinal) { const f = r[0].transcript.trim(); if (f) voiceCommitted = `${voiceCommitted} ${/[.!?]$/.test(f) ? f : f + '.'}`.trim(); } // a pause ends a phrase: keep it, keep listening
      else interim += r[0].transcript;
    }
    pendingVoiceText = interim.trim();
    liveTranscript.value = `${voiceCommitted} ${pendingVoiceText}`.trim();
  };
} else {
  console.warn("Speech recognition not supported in this browser.");
}
// Hands-free capture: every finished phrase is split ("and then" / "next") and each part saved immediately, with a 5 s undo.
const ASSIST_UNDO_MS = 20000;
const voiceAdded = ref([]); // [{ id, title, createdAt, dayName, undoUntil }]
const voiceQueue = [];
// Every finished phrase (web webkitSpeechRecognition or native SFSpeechRecognizer) is interpreted into items
// (tasks / reminders / scheduled blocks) and shown on the confirm sheet; nothing is saved until the user confirms.
// B44 plain-word entry in the add sheet: same AI gate as voice (Pro + AI consent already given), local parser otherwise.
const parseTypedEntry = async (text) => {
  const u = auth.currentUser; let ask = null;
  try { if (u && rcProActive(u.uid) && await hasAiConsent()) ask = async (task, input) => ((await ensureAiConsent()) ? askAi(task, input) : null); } catch (e) { ask = null; }
  return parseEntry(text, { ask });
};
const voiceItems = ref([]); const voiceBusy = ref(false); const voiceSource = ref('');
const saveSpoken = async (text) => {
  pendingVoiceText = '';
  if (!voiceOpen.value || !String(text || '').trim() || voiceBusy.value || voiceItems.value.length) return;
  liveTranscript.value = text.trim();
  if (recognition) { try { recognition.stop(); } catch (e) { /* not started */ } }
  voiceBusy.value = true;
  try {
    const u = auth.currentUser;
    // AI only for Pro users who already allowed AI (no consent modal mid-dictation); otherwise the on-device parser.
    const aiOk = !!(u && rcProActive(u.uid)) && await hasAiConsent();
    const ask = aiOk ? async (task, input) => ((await ensureAiConsent()) ? askAi(task, input) : null) : null;
    const { items, source } = await interpretSpeech(text, { ask });
    voiceSource.value = source;
    voiceItems.value = items.length ? items : splitSpokenTasks(text).map((title) => ({ type: 'task', title, date: getTodayId(), start: '', durationMin: 0, remindAt: '' }));
    if (!voiceItems.value.length) voiceError.value = "Didn't catch a task. Try again.";
  } finally { voiceBusy.value = false; }
};
// Confirmed items go through the normal flows: addNewTask (daily limit, strict boss, points) for tasks and scheduled blocks,
// saveReminder (device notification, not a task, no limit) for reminders.
const confirmVoiceItems = async (items) => {
  if (voiceBusy.value) return; voiceBusy.value = true; voiceError.value = '';
  const done = [];
  try {
    for (const it of items) {
      if (!it.title || !String(it.title).trim()) continue;
      let ok = false;
      if (it.type === 'reminder') {
        const r = await saveReminder({ title: it.title.trim(), remindAt: it.remindAt }, { schedule: scheduleLocal });
        ok = r.ok; if (!ok) error.value = r.error;
      } else {
        const rec = it.recurring && it.type !== 'schedule' && (it.repeatDays || []).length ? { type: 'recurring', selectedDays: it.repeatDays.map((k) => days[k]).filter(Boolean) } : {};
        newTask.value = { ...blankTask(), ...rec, title: it.title.trim(), startTime: it.start || '', estimateMin: it.durationMin || '',
          ...(it.type === 'schedule' ? { sched: { ...blankSchedule(it.date), on: true, date: it.date, time: it.start || '09:00' } }
            : deferTo(it.date) ? { sched: { ...blankSchedule(it.date), on: true, date: it.date, time: it.start || '' } } : {}) };
        capOverride.value = true;
        ok = !!(await addNewTask()) && (it.type === 'schedule' || !!deferTo(it.date) || (await lastAddPersist));
        capOverride.value = false;
      }
      if (!ok) { voiceError.value = `${it.title}: ${error.value || 'could not be saved.'}`; break; }
      done.push(it);
      voiceAdded.value = [...voiceAdded.value, { id: `${Date.now()}-${Math.random()}`, title: `${it.type === 'reminder' ? '⏰ ' : it.type === 'schedule' ? '📅 ' : ''}${it.title}`, undoUntil: 0 }];
    }
    // The modal emits COPIES of its rows, so match by position (not identity): keep only what wasn't saved. Matching by identity
    // never removed anything, so the list stayed non-empty and the modal never closed after a successful Save.
    voiceItems.value = voiceError.value ? items.filter((x) => !done.includes(x)) : [];
    if (voiceError.value) showNoteToast(voiceError.value, { error: true });
    else cancelVoiceInput(); // saved: close and clear the transcript/state now (undo stays available in the toasts)
  } finally { voiceBusy.value = false; }
};
const relistenVoice = () => { voiceItems.value = []; startVoiceInput(); };
const drainVoiceQueue = async () => {
  if (voiceSubmitting) return;
  voiceSubmitting = true;
  try {
    while (voiceQueue.length) {
      const title = voiceQueue.shift();
      if (!userId.value) { voiceError.value = 'Sign in to add tasks by voice.'; voiceQueue.length = 0; break; }
      newTask.value = { ...blankTask(), title };
      capOverride.value = true; // hands-free never stops on the active-task cap warning
      const ok = await addNewTask() && (await lastAddPersist);
      capOverride.value = false;
      if (!ok) {
        voiceAddFailed = true;
        voiceError.value = error.value || 'Could not add the task.';
        if (recognition) { try { recognition.stop(); } catch (e) { /* not started */ } }
        continue;
      }
      const saved = [...(selectedDayRoutine.value || [])].filter((x) => x.title === title).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))[0];
      const entry = { id: `${Date.now()}-${Math.random()}`, title, createdAt: saved?.createdAt, dayName: days[selectedDayIndex.value]?.day, undoUntil: Date.now() + UNDO_MS };
      voiceAdded.value = [...voiceAdded.value, entry];
      setTimeout(() => { voiceAdded.value = voiceAdded.value.map((e) => (e.id === entry.id ? { ...e, undoUntil: 0 } : e)); }, UNDO_MS);
    }
  } catch (e) {
    console.error('Voice task failed:', e);
    voiceAddFailed = true;
    voiceError.value = 'Could not add the task. Please try again.';
  } finally { voiceSubmitting = false; }
};
// Today's list stays hidden until Start Day: tell the user where the spoken task went instead of leaving them guessing.
const voiceHint = computed(() => (voiceAdded.value.length && isViewingToday.value && !canViewSelectedDayTasks.value ? "Saved. Today's list is hidden until you tap Start Day." : ''));
const undoVoiceTask = async (entry) => {
  if (!entry?.createdAt || !entry.dayName || !userId.value) return;
  const key = `${entry.createdAt}|${entry.title}`;
  await lastAddPersist;
  try {
    await commitDayTasks(userId.value, entry.dayName, (live) => markTaskRemoved(live, (t) => taskKey(t) === key));
    selectedDayRoutine.value = (selectedDayRoutine.value || []).filter((t) => taskKey(t) !== key);
    voiceAdded.value = voiceAdded.value.filter((e) => e.id !== entry.id);
  } catch (e) { console.error('Undo failed:', e); }
};
const cancelVoiceInput = () => {
  voiceAddFailed = false;
  voiceOpen.value = false; voiceItems.value = [];
  if (nativeStop) { const st = nativeStop; nativeStop = null; (st.cancel || st)(); }
  voiceCommitted = ''; voiceFinishing = false;
  if (recognition) { try { recognition.abort(); } catch (e) { /* not started */ } }
  listening.value = false;
  voiceOpen.value = false;
  voiceError.value = '';
  liveTranscript.value = '';
  pendingVoiceText = '';
  voiceAdded.value = voiceAdded.value.filter((e) => e.undoUntil > Date.now()); // keep live undo chips as toasts
};

// Done while listening: stop and organise the whole dictation into items for the review list.
const finishVoiceInput = () => {
  if (!voiceOpen.value || voiceBusy.value || voiceItems.value.length) return;
  if (nativeStop) { const st = nativeStop; nativeStop = null; (st.finish || st)(); return; } // native onFinal -> saveSpoken
  const all = `${voiceCommitted} ${pendingVoiceText}`.trim();
  if (recognition && listening.value) { voiceFinishing = true; try { recognition.stop(); } catch (e) { voiceFinishing = false; } }
  if (!voiceFinishing) { if (all) saveSpoken(all); else voiceError.value = "Didn't catch anything. Try again."; }
};
const startVoiceInput = () => {
  if (!gatePro(_proRouter, 'voice')) return;
  voiceAddFailed = false; voiceCommitted = ''; voiceFinishing = false;
  voiceAdded.value = [];
  voiceOpen.value = true; // always show the modal, even when recognition is unavailable
  liveTranscript.value = '';
  voiceError.value = '';
  pendingVoiceText = '';
  voiceItems.value = [];
  if (nativeVoiceIn) {
    startNativeSpeech({ onPartial: (t) => { liveTranscript.value = t; }, onFinal: (t) => saveSpoken(t), onError: (m) => { voiceError.value = m; }, onState: (v) => { listening.value = v; } })
      .then((stop) => { nativeStop = stop; });
    return;
  }
  if (!recognition) return;
  try { recognition.start(); }
  catch (e) {
    if (e && e.name === 'InvalidStateError') {
      // A previous session is still winding down (common on iOS): abort it and retry shortly instead of showing a dead "Listening..."
      try { recognition.abort(); } catch (e2) { /* ignore */ }
      setTimeout(() => {
        if (!voiceOpen.value) return;
        try { recognition.start(); } catch (e3) { voiceError.value = 'Could not start voice input. Close this and try again.'; }
      }, 300);
    } else voiceError.value = 'Could not start voice input.';
  }
};

function toggleRecurring() {
  console.log('Clicked! Current type:', newTask.value.type)
  newTask.value.type = newTask.value.type === 'recurring' ? 'one-time' : 'recurring'
  console.log('New type:', newTask.value.type)
}




// Function to start spinning for a specific task
const startSpinning = (index) => {
  spinningTasks.value[index] = true;

  // Stop spinning after a set duration (e.g., 5 seconds)
  setTimeout(() => {
    spinningTasks.value[index] = false;
  }, 5000); // Adjust the duration as needed
};
const isLoading = ref(true);
onMounted(async () => {
  try {
    isLoading.value = true; // Start loading
    await new Promise((resolve) => setTimeout(resolve, 2000)); // Simulate data fetching

    // Safeguard to ensure selectedDayRoutine is defined and iterable
    if (!selectedDayRoutine.value || !Array.isArray(selectedDayRoutine.value)) {
      selectedDayRoutine.value = [];
    }

    // Iterate over tasks and update their 'completed' status if the date is in the past
    selectedDayRoutine.value.forEach((task) => {
      if (task.date) {
        const taskDate = new Date(task.date); // Assuming tasks have a `date` property in YYYY-MM-DD format
        const today = new Date();

        // Check if the task date is in the past
        if (taskDate < today) {
          task.completed = false; // Reset completed status
        }
      }
    });
  } catch (error) {
    console.error('Error loading tasks:', error);
  } finally {
    isLoading.value = false; // Stop loading after data is fetched
  }
});
const taskDetailModalOpen = ref(false);
const taskDetail = ref({});
const openTaskDetailModal = (task) => {
  sfx('open');
  taskDetail.value = task;
  taskDetailModalOpen.value = true;
};

// details sheet "Add video": hand over to the existing video-link modal (closes the sheet so it is not stacked under it)
const videoFromDetail = () => { const i = realIndex(taskDetail.value); if (i < 0) return; closeTaskDetailModal(); openYouTubeModal(i); };
// details sheet "Add photo or file": same handleUpload as the card's 📎, then show the new attachment in the open sheet
const uploadFromDetail = async (e) => { const i = realIndex(taskDetail.value); if (i < 0) return; await handleUpload(e, i); if (taskDetailModalOpen.value && selectedDayRoutine.value[i]) taskDetail.value = selectedDayRoutine.value[i]; };
const closeTaskDetailModal = () => {
  taskDetailModalOpen.value = false;
  taskDetail.value = {};
};
const handleUpload = async (event, taskIndex) => {
  const file = event.target.files[0];
  if (!file) return;

  const maxSize = 5 * 1024 * 1024;
  if (file.size > maxSize) {
    alert('File size must be under 5MB.');
    return;
  }

  const contentType = inferContentType(file);
  const isImage = IMAGE_TYPES.includes(contentType) || String(file.type || '').startsWith('image/');
  const isDoc = DOC_TYPES.includes(contentType);

  if (!isImage && !isDoc) {
    alert('Only images or common documents allowed.');
    return;
  }
  if (String(contentType) === 'image/svg+xml') {
    alert('Only images or common documents allowed.');
    return;
  }

  let uploaded = null;
  try {
    uploaded = await uploadStoredFile(file, { kind: isImage ? 'task-image' : 'task-file' });
  } catch (error) {
    alert(error.userMessage || 'Only images or common documents allowed.');
    return;
  }

  // Update task with appropriate URL
  const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${days[selectedDayIndex.value].day}`);
  const docSnap = await getDoc(selectedDayDocRef);
  if (!docSnap.exists()) { await removeStoredFile(uploaded); return; }

  const tasks = docSnap.data().tasks;
  const previous = isImage
    ? (tasks[taskIndex].imageRef || tasks[taskIndex].imageURL)
    : (tasks[taskIndex].fileRef || tasks[taskIndex].fileURL);
  if (isImage) {
    tasks[taskIndex].imageURL = uploaded.url;
    tasks[taskIndex].imageRef = { v: uploaded.v, key: uploaded.key, name: uploaded.name, contentType: uploaded.contentType, size: uploaded.size };
  } else {
    tasks[taskIndex].fileURL = uploaded.url;
    tasks[taskIndex].fileRef = { v: uploaded.v, key: uploaded.key, name: uploaded.name, contentType: uploaded.contentType, size: uploaded.size };
    tasks[taskIndex].fileName = file.name;
  }

  try {
    await updateDoc(selectedDayDocRef, { tasks });
  } catch (error) {
    await removeStoredFile(uploaded);
    throw error;
  }
  selectedDayRoutine.value[taskIndex] = tasks[taskIndex];
  if (previous) { try { await removeStoredFile(previous); } catch (e) { /* replacement already saved */ } }
};

const removeTaskAttachment = async (field) => {
  if (!taskDetail.value?.[field]) return;

  const confirmed = confirm(`Are you sure you want to remove this ${field.includes("image") ? "image" : "file"}?`);
  if (!confirmed) return;

  try {
    const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${days[selectedDayIndex.value].day}`);
    const docSnap = await getDoc(selectedDayDocRef);

    if (docSnap.exists()) {
      const tasks = docSnap.data().tasks;
      const taskIndex = tasks.findIndex(t =>
          t.title === taskDetail.value.title &&
          t.createdAt === taskDetail.value.createdAt
      );

      if (taskIndex !== -1) {
        const stored = field === 'imageURL'
          ? (tasks[taskIndex].imageRef || taskDetail.value.imageRef || taskDetail.value[field])
          : (tasks[taskIndex].fileRef || taskDetail.value.fileRef || taskDetail.value[field]);

        await removeStoredFile(stored);

        // Remove the file/image fields
        tasks[taskIndex][field] = null;
        if (field === 'imageURL') tasks[taskIndex].imageRef = null;

        // If file, also remove name/type
        if (field === 'fileURL') {
          tasks[taskIndex].fileName = null;
          tasks[taskIndex].fileType = null;
          tasks[taskIndex].fileRef = null;
        }

        await updateDoc(selectedDayDocRef, { tasks });

        // Update local state
        selectedDayRoutine.value[taskIndex][field] = null;
        taskDetail.value[field] = null;
        if (field === 'imageURL') taskDetail.value.imageRef = null;
        if (field === 'fileURL') {
          taskDetail.value.fileName = null;
          taskDetail.value.fileType = null;
          taskDetail.value.fileRef = null;
        }

        console.log(`${field} removed.`);
      }
    }
  } catch (error) {
    console.error(`Error removing ${field}:`, error);
  }
};

const showImagePreview = ref(false);
const toggleTaskImportance = async (index) => {
  if (blockIfShut()) return false;
  const task = { ...selectedDayRoutine.value[index] };
  task.important = !task.important;
  if (task.important) setTimeout(() => coachStart('important-added'), 1500);

  // Voice feedback
  const voiceMessage = task.important ? "Got it. That one's important." : "Okay, it's not marked important anymore.";
  speak(voiceMessage);

  // Update local array
  selectedDayRoutine.value.splice(index, 1, task);

  // Update Firestore
  const selectedDayDocRef = doc(db, 'weeklyRoutines', `${userId.value}_${days[selectedDayIndex.value].day}`);
  const docSnap = await getDoc(selectedDayDocRef);
  if (!docSnap.exists()) return;

  const tasks = docSnap.data().tasks;
  tasks[index] = task;
  await updateDoc(selectedDayDocRef, { tasks });
};

const saveDailyPerformance = async () => {
  const today = new Date();
  const dateStr = localYMD(today); // local YYYY-MM-DD
  const docRef = doc(db, 'dailyReports', `${userId.value}_${dateStr}`);

  const completedCount = selectedDayRoutine.value.filter(task => task.completed).length;
  const totalCount = selectedDayRoutine.value.length + wontDoTasks.value.length;

  const streakGained = streakProgress.value >= DAILY_STREAK_MIN; // distinct non-pending tasks completed today (one-time tasks leave the list once done)

  await setDoc(docRef, {
    userId: userId.value,
    date: dateStr,
    totalTasks: totalCount,
    completedTasks: completedCount,
    streakGained,
    updatedAt: serverTimestamp()
  });

  console.log("✅ Daily performance saved.");
};
const activeLabels = ref([]);

function toggleLabelHighlight(label) {
  const index = activeLabels.value.indexOf(label);
  if (index > -1) {
    activeLabels.value.splice(index, 1); // remove label
  } else {
    activeLabels.value.push(label); // add label
  }
}

const youtubeModalOpen = ref(false);
const selectedYouTubeTaskIndex = ref(null);
const youtubeInput = ref('');
const openYouTubeModal = (index) => {
  selectedYouTubeTaskIndex.value = index;
  youtubeInput.value = selectedDayRoutine.value[index].youtubeURL || '';
  youtubeModalOpen.value = true;
};

const closeYouTubeModal = () => {
  youtubeModalOpen.value = false;
  youtubeInput.value = '';
};

const saveYouTubeLink = async () => {
  const index = selectedYouTubeTaskIndex.value;
  const task = selectedDayRoutine.value[index];
  task.youtubeURL = youtubeInput.value;

  const day = days[selectedDayIndex.value].day;
  const docRef = doc(db, 'weeklyRoutines', `${userId.value}_${day}`);
  const docSnap = await getDoc(docRef);
  if (!docSnap.exists()) return;

  const tasks = docSnap.data().tasks;
  tasks[index] = task;

  await updateDoc(docRef, { tasks });
  selectedDayRoutine.value[index] = task;

  closeYouTubeModal();
};
const showWorkoutModal = ref(false);
const workoutPreferences = reactive({
  goal: 'General Fitness',
  duration: 20,
  equipment: 'None',
  fitnessLevel: 'Beginner',
  focusArea: 'Full Body',
  intensity: 'Moderate',
  daysPerWeek: 6,
  maxPerDay: 3, // default
  style: '',
  targetAudience: '',
  timeOfDay: ''
});


const openWorkoutModal = async () => {
  if (!(await requirePro(_proRouter, 'aiCoach'))) return;
  showWorkoutModal.value = true;
};const closeWorkoutModal = () => {
  showWorkoutModal.value = false;
};

const generateWorkoutRoutine = async () => {
  if (!(await requirePro(_proRouter, 'aiCoach'))) { closeWorkoutModal(); return; }
  if (!(await ensureAiConsent())) { closeWorkoutModal(); return; } // one-time OpenAI data-sharing consent (declined => nothing is sent)
  closeWorkoutModal();
  isLoading.value = true;

  let equipmentDetails = '';
  if (workoutPreferences.equipment === 'None') {
    equipmentDetails = 'No equipment at all';
  } else if (workoutPreferences.equipment === 'Resistance Bands') {
    equipmentDetails = 'Only resistance bands';
  } else if (workoutPreferences.equipment === 'Resistance Bands + Equipment') {
    equipmentDetails = 'Resistance bands with dumbbells or kettlebells';
  } else {
    equipmentDetails = 'Full gym equipment';
  }

  const prompt = `Create a ${workoutPreferences.daysPerWeek}-day workout routine for someone who wants to train with: ${equipmentDetails}.
Goal: ${workoutPreferences.goal}, Duration: ${workoutPreferences.duration} minutes, Fitness Level: ${workoutPreferences.fitnessLevel}, Focus: ${workoutPreferences.focusArea}, Intensity: ${workoutPreferences.intensity}, Style: ${workoutPreferences.style || 'any'}.
Limit to a maximum of ${workoutPreferences.maxPerDay} workouts per day.
Return in JSON format like:
{
  "Mon": [{ "title": "...", "type": "recurring", "completed": false }],
  ...
}`;

  try {
    const response = await askAi('workout', { ...workoutPreferences }); // prompt is built server-side
    const result = JSON.parse(response.content);
    applyGeneratedRoutine(result);
  } catch (err) {
    console.error("AI Error:", err);
    alert("Failed to generate workout routine.");
  } finally {
    isLoading.value = false;
  }
};


const applyGeneratedRoutine = async (generatedWeek) => {
  try {
    for (const [day, tasks] of Object.entries(generatedWeek)) {
      const docRef = doc(db, "weeklyRoutines", `${userId.value}_${day}`);
      await setDoc(docRef, {
        tasks: tasks.map(({ youtubeURL, ...task }) => ({ // AI-invented video links are dropped (they are fabricated / dead)
          ...task,
          createdAt: new Date().toISOString(),
          userId: userId.value,
          labels: ["Workout"],
          important: false,
          notes: "",
        })),
        updatedAt: serverTimestamp(),
      });
    }

    alert("✅ Your AI workout routine is ready! It is a general suggestion, not medical advice. Check with a doctor before starting a new exercise program.");
    if (selectedDayIndex.value !== -1) fetchSelectedDayRoutine();
  } catch (err) {
    console.error("Error applying AI routine:", err);
  }
};

const canViewSelectedDayTasks = computed(() => {
  const todayIndex = new Date().getDay();

  // Other days should always be viewable
  if (selectedDayIndex.value !== todayIndex) {
    return true;
  }

  // 8-hour day: the list is open while a plan is waiting for its tasks and while the window runs (no separate Start Day press needed)
  if (eh.phase.value === 'running' || eh.phase.value === 'ready') return true;

  // Today requires Start Day
  return daySession.value.started && !daySession.value.ended;
});

// ─── Task planning (logic lives in @/utils/taskPlanning and @/composables) ───
watchMilestones(() => calculateCompletionPercentage(), milestones, selectedDayIndex);

const FULL_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const isDraggingTask = ref(false);
const reorderSettling = ref(false); // keeps entrance animations off while the DOM settles after a drop (no replay/flash)
let settleTimer = null;
const taskSectionsRef = ref(null);
// Drop from TaskSections (smooth reorder over headers + cards): reorder locally, and if the card landed under another
// section header, save its new section (persisted like any other edit).
const onSectionDrop = async ({ key, section, order }) => {
  const full = [...displayTasks.value];
  const t = full.find((x) => taskKey(x) === key); if (!t) return;
  onReorder(mergeOrder(full, order, taskKey, key));
  await nextTick();
  if (sectionOf(t) !== section) await moveTaskToSection(t, section);
};
const onSectionDragEnd = (changed) => { isDraggingTask.value = false; settleReorder(); playSound('dragEnd'); if (changed) handleDragEnd(); };
// "Move to Morning/Afternoon" (... menu) and cross-section drops. Saved as task.section; opens the target section.
const moveTaskToSection = async (task, section) => {
  if (!isSection(section)) return;
  const live = (selectedDayRoutine.value || []).find((x) => taskKey(x) === taskKey(task)) || task;
  if (live.section === section) return;
  taskSectionsRef.value?.expand?.(section);
  await editTask(realIndex(live), live, { section });
};
const settleReorder = () => { reorderSettling.value = true; clearTimeout(settleTimer); settleTimer = setTimeout(() => { reorderSettling.value = false; }, 600); };
const onDragStart = () => {
  isDraggingTask.value = true; reorderSettling.value = true;
  const sel = window.getSelection && window.getSelection();
  if (sel && sel.removeAllRanges) sel.removeAllRanges();
  playSound('dragStart');
};
const todayDayName = () => days[new Date().getDay()].day;
const isViewingToday = computed(() => selectedDayIndex.value === todayIdx.value);

// Repeat: Daily / Weekly / Once, built on the existing Recurring type + Days selection
const repeatMode = computed({
  get: () => newTask.value.type === 'one-time' ? 'once'
      : (newTask.value.selectedDays.length === days.length ? 'daily' : 'weekly'),
  set: (v) => {
    if (v === 'once') { newTask.value.type = 'one-time'; newTask.value.selectedDays = []; }
    else if (v === 'daily') { newTask.value.type = 'recurring'; newTask.value.selectedDays = [...days]; }
    else { newTask.value.type = 'recurring'; newTask.value.selectedDays = []; }
  }
});

// (legacy note) the old soft active-task cap
const capWarning = ref(false);
const capOverride = ref(false);
const addsToToday = () => {
  const todayName = todayDayName();
  const sel = newTask.value.selectedDays;
  return sel.length > 0 ? sel.some((d) => d.day === todayName) : isViewingToday.value;
};
// The soft "3 active tasks today" nudge was removed (it no longer blocks or shows a message); the real per-plan limit is dailyLimitGate.
const isCapBlocked = () => false;
const addAnyway = () => { capOverride.value = true; capWarning.value = false; addNewTask(); };
watch(modalOpen, (open) => { if (!open) { capWarning.value = false; capOverride.value = false; limitHit.value = null; } });

// Load summary + schedule
const todayLoad = computed(() => loadSummary(selectedDayRoutine.value, eh.dayHours.value * 60));
const schedule = computed(() => buildSchedule(selectedDayRoutine.value));
const showSchedule = ref(false);

// Inline expand (tap card) + inline field editing, saved with the task
const expandedKey = ref(null);
const toggleExpanded = (task) => {
  expandedKey.value = expandedKey.value === taskKey(task) ? null : taskKey(task);
};
const patchTask = async (index, task, patch) => {
  if (blockIfShut()) return false;
  if (patch.status === 'pending' && !task.pendingSince) patch = { ...patch, pendingSince: new Date().toISOString() }; // wait time for the morning report
  try {
    const before = { createdAt: task.createdAt, title: task.title }; // stored identity before this edit
    const dayName = days[selectedDayIndex.value].day;
    Object.assign(task, patch);
    if (patch.estimateMin !== undefined) task.estimateMin = Number(patch.estimateMin) || 0;
    let saved = patch.estimateMin !== undefined ? { ...patch, estimateMin: task.estimateMin } : patch;
    // re-estimate when the inputs change (only possible outside a running lock: estimateMin/title are locked fields there)
    if (['estimateMin', 'title', 'notes', 'priority'].some((k) => patch[k] !== undefined)) {
      const e = estimateFor(task);
      const { points, createdAt, ...rest } = e;
      Object.assign(task, rest);
      if (patch.points !== undefined) task.points = points;
      saved = { ...saved, ...rest, ...(patch.points !== undefined ? { points } : {}) };
    }
    await patchStoredTask(userId.value, dayName, before, index, saved);
    return true;
  } catch (e) {
    if (!lockMessage(e)) console.error('Error saving task field:', e);
    if (isLockError(e)) fetchSelectedDayRoutine();
    return false;
  }
};

// ── Edit task: estimate chips (locked once the timer starts), "all repeating days" option ──
const seriesKey = ref(null);
const editTask = async (index, task, rawPatch) => {
  let patch = safeEditPatch(rawPatch); // an edit never completes a task
  if (patch.startTime && patch.section === undefined && sectionFromTime(patch.startTime)) patch = { ...patch, section: sectionFromTime(patch.startTime) }; // a new time moves the card to its section
  if (!Object.keys(patch).length) return;
  const oldKey = taskKey(task);
  if (patch.estimateMin !== undefined) {
    patch.estimateMin = cleanEstimate(patch.estimateMin);
    // editable during lock-in and after play: a started timer's end time moves with the new duration
    if (timerStarted(task)) patch = { ...patch, ...retimePatch(task, patch.estimateMin) };
  }
  if ((await patchTask(index, task, patch)) === false) return false;
  if (patch.timerEndTime && task.timerActive && !task.timerPausedAt) { try { scheduleTimerDone(task); } catch (e) { /* notification reschedule best-effort */ } }
  if (seriesKey.value === oldKey) {
    const sp = seriesPatch(patch);
    if (Object.keys(sp).length) await applyToSeries(oldKey, sp);
    if (patch.title) seriesKey.value = taskKey(task);
  }
};
// Copy the editable fields to every other weekday copy of a repeating task (one transaction).
const applyToSeries = async (key, sp) => {
  const others = days.filter((d, i) => i !== selectedDayIndex.value);
  try {
    await trackWrite(runTransaction(db, async (tx) => {
      const refs = others.map((d) => doc(db, 'weeklyRoutines', `${userId.value}_${d.day}`));
      const snaps = await Promise.all(refs.map((r) => tx.get(r)));
      snaps.forEach((snap, i) => {
        if (!snap.exists()) return;
        const l = snap.data().tasks || [];
        if (!l.some((t) => taskKey(t) === key)) return;
        tx.update(refs[i], { tasks: l.map((t) => (taskKey(t) === key ? { ...t, ...sp } : t)), updatedAt: serverTimestamp() });
      });
    }));
  } catch (e) { console.error('series edit', e); showNoteToast('Saved for this day, but the other repeating days could not be updated. Try the edit again.', { error: true }); }
};

// ── Rollover notice (in-app once per rollover + device notification when it runs) ──
const rollover = ref(null);
const rolledKeys = ref([]);
const notifyRollover = (titles) => {
  if (!titles || !titles.length) return;
  scheduleLocal(`rollover:${getTodayId()}:${titles.join('|')}`, { title: 'Tasks moved to tomorrow', body: rolloverNotifBody(titles), at: new Date(Date.now() + 2000), route: '/home', type: 'rollover' });
};
watch([selectedDayRoutine, isViewingToday, userId], () => {
  if (!isViewingToday.value || !userId.value || typeof localStorage === 'undefined') return;
  const p = pendingRollover(selectedDayRoutine.value, loadSeen(localStorage, userId.value));
  if (p) rollover.value = p;
});
const dismissRollover = () => { if (rollover.value) markSeen(localStorage, userId.value, rollover.value.ids); rollover.value = null; };
const highlightRollover = () => {
  rolledKeys.value = rollover.value ? rollover.value.tasks.map(taskKey) : [];
  dismissRollover();
  setTimeout(() => { rolledKeys.value = []; }, 8000);
};

// "Break it down" (⋯ menu): AI first steps -> preview sheet -> appended as subtasks (same patch path as the checklist). Errors stay in the sheet.
const bd = ref({ open: false, task: null, steps: [], loading: false, error: '' });
let bdSeq = 0;
const runBreakdown = async () => {
  const task = bd.value.task; if (!task) return; const seq = ++bdSeq;
  bd.value = { ...bd.value, loading: true, error: '', steps: [] };
  try {
    if (!(await ensureAiConsent())) throw Object.assign(new Error('AI consent declined'), { status: 'consent-declined' }); // one-time data-sharing consent first
    const data = await askAi('breakdown', { title: task.title || '', notes: String(task.notes || task.description || '').slice(0, 600) });
    const steps = scoreSteps(data && data.steps, task.title);
    if (seq !== bdSeq || !bd.value.open) return;
    bd.value = { ...bd.value, loading: false, steps, error: steps.length ? '' : breakdownError({}) };
  } catch (e) { if (seq === bdSeq && bd.value.open) bd.value = { ...bd.value, loading: false, error: breakdownError(e) }; }
};
const openBreakdown = (task) => { if (blockIfShut()) return; if (!gatePro(_proRouter, 'breakdown')) return; bd.value = { open: true, task, steps: [], loading: true, error: '' }; runBreakdown(); };
const closeBreakdown = () => { bdSeq++; bd.value = { open: false, task: null, steps: [], loading: false, error: '' }; };
const confirmBreakdown = async (chosen) => {
  const task = bd.value.task; closeBreakdown();
  if (!chosen || !chosen.length) return;
  const idx = findTaskIndex(selectedDayRoutine.value, task); // list may have been re-read while the AI was thinking
  if (idx < 0) { showNoteToast('That task changed. Steps not added.', { error: true }); return; }
  const cur = selectedDayRoutine.value[idx];
  await onSubtaskPatch(idx, cur, { subtasks: appendSteps(subtasksOf(cur), chosen) });
};

// Subtasks: saved through the same patch path; optionally complete the parent when all are done
const onSubtaskPatch = async (index, task, patch) => {
  if (blockIfShut()) return false;
  await patchTask(index, task, patch);
  if (shouldAutoComplete(task)) await toggleTaskCompletion(index);
};

// Shutdown ritual
const clockTick = ref(Date.now());
let clockTimer = setInterval(() => { clockTick.value = Date.now(); }, 60000);
onBeforeUnmount(() => clearInterval(clockTimer));
const suggestShutdown = computed(() =>
  new Date(clockTick.value).getHours() >= 18 && !daySession.value.ended && !shutdownDismissed.value);
const shutdownDismissed = ref(false);
const shutdownOpen = ref(false);
const shutdownDone = ref([]);
const shutdownOpenTasks = ref([]);
const shutdownBusy = ref(false);
const openShutdown = async () => {
  shutdownOpen.value = true;
  try {
    const tasks = userId.value ? await loadDayTasks(userId.value, todayDayName()) : [];
    shutdownDone.value = tasks.filter((t) => t.completed);
    shutdownOpenTasks.value = tasks.filter((t) => !t.completed && t.status !== 'pending'); // pending: no carry/nag
  } catch (e) { console.error('Shutdown load failed:', e); }
};
// Wrap-up: unfinished tasks simply stay in the current list for the next session (nothing is moved to another day).
const finishShutdown = async () => {
  shutdownBusy.value = true;
  try {
    try { await saveDailyPerformance(); } catch (e) { console.error(e); }
    shutdownOpen.value = false;
    shutdownDismissed.value = true;
    if (daySession.value.started && !daySession.value.ended) await endDay(); // existing End Day logic
    else if (!daySession.value.ended && userId.value) { // wrapped up without pressing Start Day: still mark today done
      const now = new Date();
      await setDoc(doc(db, 'userSettings', userId.value), { daySessions: { [getTodayId()]: { ended: true, endTime: serverTimestamp(), updatedAt: serverTimestamp() } } }, { merge: true });
      daySession.value = { ...daySession.value, ended: true, endTime: now, endedAtText: formatSessionTime(now) };
    }
    await fetchSelectedDayRoutine();
  } catch (e) {
    if (!lockMessage(e)) console.error('Shutdown failed:', e);
  } finally {
    shutdownBusy.value = false;
  }
};

// ── 8-hour day: sync with the server, auto-start the locked window, keep the card's task list ──
const ehTasksCache = ref([]);
const ehTasks = computed(() => (isToday(selectedDayIndex.value) || selectedDayLocked.value ? selectedDayRoutine.value : ehTasksCache.value));
// timed tasks: any add / edit / reschedule / delete / complete on today's list re-plans the on-device pings (debounced)
watch(selectedDayRoutine, () => { if (isToday(selectedDayIndex.value)) resyncNotifications(); }, { deep: true });
watch(selectedDayRoutine, (l) => { if (isToday(selectedDayIndex.value) || selectedDayLocked.value) ehTasksCache.value = [...(l || [])]; }, { deep: true });
// Scheduled notifications: resync on any schedule/today-list change (declared after selectedDayRoutine to avoid TDZ).
watch(scheduledList, resyncNotifications);
watch(() => selectedDayRoutine.value.map((t) => `${t.scheduledId || ''}:${t.completed ? 1 : 0}:${t.time || ''}`).join(','), resyncNotifications);
watch(userId, (u) => { if (u) syncAfterAuth(); }, { immediate: true }); // also saves the wake time picked in onboarding if the account has no plan yet
const ehStartError = ref('');
let ehStarting = false;
// Legacy per-day session: opened quietly when the 8-hour window starts (so End Day / shutdown / stats keep working as before).
const ensureLegacyDayStarted = async () => {
  if (!userId.value || (daySession.value.started && !daySession.value.ended)) return;
  const now = new Date();
  await setDoc(doc(db, 'userSettings', userId.value), { daySessions: { [getTodayId()]: { started: true, ended: false, startTime: serverTimestamp(), endTime: null, updatedAt: serverTimestamp() } } }, { merge: true });
  daySession.value = { started: true, ended: false, startTime: now, endTime: null, startedAtText: formatSessionTime(now), endedAtText: '' };
};
// Morning flow (replaces the old auto-start at the wake time / when the task list matched the plan):
// on the first open of a new day (phase 'ready', no lock today) ask "How many hours will you dedicate today?" (3..12h, half hours,
// preselected to the last choice or 8), then "Are you sure? Your day will end at H:MM". The countdown starts ONLY on Confirm
// (end = confirm time + hours, frozen for the day). Nothing starts by itself any more.
const dayPromptOpen = ref(false);
const ehBusy = ref(false);
// no plan yet => no dayKey: an empty skipDate must not read as "skipped today" (that blocked Start Day for planless web users)
const lockInToday = computed(() => lockIn.value.enabled && !(lockIn.value.skipDate && lockIn.value.skipDate === (eh.phaseInfo.value.dayKey || '')));
const openDayPrompt = () => { if (!gatePro(_proRouter, 'lockIn')) return; if (lockInToday.value && eh.phase.value === 'ready' && !eh.phaseInfo.value.scheduled && !eh.running.value && isToday(selectedDayIndex.value)) { ehStartError.value = ''; dayPromptOpen.value = true; } };
// B44 wake-up auto-lock: iOS already locked the apps at the wake time, so on open the day's server lock is created from that time
// (no prompt, no Confirm). Once per day key; a refusal (e.g. window over) falls back to the normal prompt.
let wakeReconciled = '';
const reconcileWakeLock = async () => {
  const pi = eh.phaseInfo.value; const dk = pi.dayKey || '';
  if (!dk || wakeReconciled === dk || ehStarting) return false;
  if (!shouldReconcileWake({ enabled: effWakeAuto.value, lockInToday: lockInToday.value, phase: eh.phase.value, hasLock: !!eh.lock.value, wakeMs: pi.wakeMs, nowMs: eh.nowMs(), hours: eh.hoursPref.value })) return false;
  if (lockAvailable()) { const ws = await clingLock.wakeLockStatus().catch(() => null); if (!ws || !ws.scheduled) return false; } // iOS never locked (no Screen Time / apps): normal prompt
  wakeReconciled = dk; ehStarting = true;
  try { await eh.startNow(eh.hoursPref.value, null, { autoWake: true }); await ensureLegacyDayStarted().catch(() => {}); await fetchSelectedDayRoutine(); return true; }
  catch (e) { console.warn('wake lock reconcile:', e && e.message); return false; }
  finally { ehStarting = false; }
};
const dayPromptState = () => ({ phase: eh.phase.value, running: eh.running.value, hasLock: !!eh.lock.value, scheduled: !!eh.phaseInfo.value.scheduled, dayKey: eh.phaseInfo.value.dayKey || '', promptSeen: promptSeenFor(), open: dayPromptOpen.value, signedIn: !!userId.value, lockIn: lockInToday.value, today: isToday(selectedDayIndex.value) });
const maybeShowDayPrompt = async () => {
  if (closeDayPrompt(dayPromptState())) { dayPromptOpen.value = false; return; }
  if (!autoOpenDayPrompt(dayPromptState())) return;
  if (await reconcileWakeLock()) return;
  if (closeDayPrompt(dayPromptState())) { dayPromptOpen.value = false; return; } // a session can appear during the await
  if (!autoOpenDayPrompt(dayPromptState())) return;
  markPromptSeen(eh.phaseInfo.value.dayKey || ''); openDayPrompt();
};
watch(() => [eh.phase.value, eh.running.value, eh.lock.value && eh.lock.value.endMs], () => { if (closeDayPrompt(dayPromptState())) dayPromptOpen.value = false; });
// Step 2 of a new session: the native picker, pre-filled with the last session's apps (App Group "lock.selection.lastUsed", else the
// global selection, else empty). Saving makes it the shield's selection; Begin then records it as the new last-used one.
const sessionAppsPick = ref(null);
const pickSessionApps = async () => {
  try { if (!lockAvailable()) return; const a0 = await clingLock.requestAuthorization(); if (a0.status !== 'approved') { ehStartError.value = 'Screen Time permission was not given.'; return; }
    const r = await clingLock.pickApps({ session: true }); if (r && r.saved) sessionAppsPick.value = sessionApps(r);
    else if (!sessionAppsPick.value) { const st = await clingLock.status(); sessionAppsPick.value = st.selectionCount > 0 ? { apps: st.selectionCount, categories: 0, sites: 0 } : null; }
  } catch (e) { showNoteToast((e && e.message) || 'Could not update locked apps.', { error: true }); }
};
const confirmDayStart = async (hours, opts = {}) => {
  if (ehStarting) return;
  if (!lockInToday.value) { ehStartError.value = lockIn.value.enabled ? 'Lock-in is skipped for today.' : 'Lock-in is off. Turn it on in Settings (Profile > Preferences).'; return; }
  ehStarting = true; ehBusy.value = true; ehStartError.value = '';
  try {
    await setDayLengthHours(hours); // remembered as next morning's preselection (users/{uid}.dayLengthHours + localStorage)
    await lastAddPersist; // the server counts what is stored: wait for any pending add
    // Compat with a server that still requires plan.taskCount === list size: sync it to what is stored first (allowed in the ready phase).
    { const plan = eh.plan.value; const n = countableIndexes(selectedDayRoutine.value || [], eh.phaseInfo.value.dayKey || '').length; const r = taskRange(hours);
      if (plan && n >= 1 && n <= r.max && plan.taskCount !== n) await eh.savePlan({ wakeTime: plan.wakeTime, taskCount: n }).catch((e) => console.warn('plan sync:', e && e.message)); }
    if (!validSessionHours(hours)) { ehStartError.value = 'Pick 1 to 12 whole hours.'; return; }
    await fetchSelectedDayRoutine(); // today's saved progress first, so the baseline is not 0 from an empty list
    const tasksNow = selectedDayRoutine.value || [];
    const preview = sessionTargetOf(tasksNow, hours, eh.stats.value).target;
    if (!(preview > 0)) { ehStartError.value = 'All done today'; return; }
    const baseline = awardOfList(tasksNow);
    const beforeKey = sessionId(eh.lock.value);
    await eh.startNow(hours, opts.blocks, { apps: opts.lock ? sessionAppsPick.value : null }); // evening mode: optional later blocks today (split day), fixed now
    const lock = eh.running.value ? eh.lock.value : null;
    if (!lock || !lock.startMs) { ehStartError.value = 'Could not start the session.'; return; }
    const goal = displayedSessionGoal(lock, preview);
    if (sessionId(lock) !== beforeKey || !readSessionGate(localStorage, lock)) {
      beginSessionGate(localStorage, lock, baseline, goal);
      writeSessionGate(lock, baseline, goal);
      sessionGateTick.value += 1;
    }
    dayPromptOpen.value = false;
    // Begin = the shield goes up NOW on the picked apps (startLock applies at once); sessionBegin stores them as the last-used selection.
    if (opts.lock) await startHardLock({ sessionBegin: true });
    await ensureLegacyDayStarted().catch((e) => console.warn('day session:', e));
    await fetchSelectedDayRoutine();
  } catch (e) { { const r = taskRange(hours); ehStartError.value = (e.code === 'no-tasks' || e.code === 'too-few') ? `Add at least ${r.min} task${r.min === 1 ? '' : 's'} for ${hoursLabel(r.hours)} ${hoursWord(r.hours)}, then confirm.` : e.code === 'too-many' ? `At most ${r.max} tasks for ${hoursLabel(r.hours)} ${hoursWord(r.hours)}. Remove some, then confirm.` : (e.message || 'Could not start the countdown'); } }
  finally { ehStarting = false; ehBusy.value = false; }
};

// ── ClingNote assistant (AssistantSheet): tool calls run through the same handlers as the buttons above ──
const todayTasksForTarget = computed(() => (isViewingToday.value ? selectedDayRoutine.value || [] : []));
// required day points: the locked boss target while the day runs, else the projection from today's tasks + chosen hours
const dayRequiredPts = computed(() => requiredPoints({ lock: eh.lock.value, tasks: todayTasksForTarget.value, hours: eh.hoursPref.value, stats: eh.stats.value }));
const sessionGateTick = ref(0);
const todayListLoaded = ref(false);
// localStorage can throw. The hold keeps the Start baseline so the day's earlier points are not treated as this session.
let gateHold = null;
let preStartAward = () => 0;
const readGate = () => {
  const lock = eh.lock.value || null;
  const stored = (sessionGateTick.value, readSessionGate(localStorage, lock));
  if (stored) { gateHold = stored; return stored; }
  const key = sessionId(lock);
  return gateHold && key && gateHold.key === key ? gateHold : null;
};
const holdGate = (row) => { if (row && row.key) gateHold = row; return row || null; };
const writeSessionGate = (lock, earned, target) => {
  const saved = beginSessionGate(localStorage, lock, earned, target);
  if (saved) return holdGate(saved);
  const key = sessionId(lock);
  if (!key) return null;
  return holdGate({ key, earned: Math.max(0, Number(earned) || 0), target: Math.max(0, Math.round(Number(target) || 0)) });
};
const listReadyForGate = (lock) => {
  if (isLoading.value || !todayListLoaded.value) return false;
  const tasks = selectedDayRoutine.value || [];
  if ((Number(lock && lock.taskCount) || 0) > 0 && !tasks.length) return false;
  return true;
};
const captureSessionGate = () => {
  const lock = eh.lock.value || null;
  if (!lock || !Number(lock.startMs)) return null;
  if (listReadyForGate(lock)) {
    const before = readSessionGate(localStorage, lock);
    const healed = healSessionGate(localStorage, lock, preStartAward(lock));
    if (healed) {
      holdGate(healed);
      if (!before || healed.earned !== before.earned) sessionGateTick.value += 1;
      return healed;
    }
  }
  const existing = readGate();
  if (existing) return existing;
  if (!eh.running.value || !listReadyForGate(lock)) return null;
  const tasks = selectedDayRoutine.value || [];
  const preview = sessionTargetOf(tasks, lock.hours != null ? lock.hours : eh.hoursPref.value, eh.stats.value).target;
  const target = displayedSessionGoal(lock, preview);
  if (!(target > 0)) return null;
  const daily = awardOfList(tasks);
  const row = writeSessionGate(lock, daily, target);
  if (row) sessionGateTick.value += 1;
  return row;
};
const sessionGate = computed(() => readGate());
const sessionEarnedPts = computed(() => {
  const g = sessionGate.value;
  if (!g) return null;
  return sessionAward(pointsAccumulated.value, g.earned);
});
// Frozen session goal (lock.target) wins over the local dailyTarget preview stored on the gate.
const sessionTargetPts = computed(() => {
  const gate = sessionGate.value;
  const shown = displayedSessionGoal(eh.lock.value, gate ? gate.target : 0);
  if (shown > 0) return shown;
  return gate ? gate.target : null;
});
const sessionGateOpen = computed(() => {
  const g = sessionGate.value;
  return !!(g && sessionUnlock({ dayEarned: Number(pointsAccumulated.value) || 0, earnedAtStart: g.earned, sessionRequired: sessionTargetPts.value }));
});
const shownSessionPts = computed(() => (sessionEarnedPts.value == null ? (pointsAccumulated.value || 0) : sessionEarnedPts.value));
const shownSessionTarget = computed(() => (isViewingToday.value ? (sessionTargetPts.value == null ? dayRequiredPts.value : sessionTargetPts.value) : 0));
const sessionGateKey = computed(() => (sessionGate.value && sessionGate.value.key) || '');
const END_CHOICE_KEY = 'cn.session.endChoice.v1';
const readEndChoice = (key) => { try { const v = JSON.parse(localStorage.getItem(END_CHOICE_KEY) || 'null'); return v && v.key === key ? v.choice : ''; } catch (e) { return ''; } };
const writeEndChoice = (key, choice) => { try { localStorage.setItem(END_CHOICE_KEY, JSON.stringify({ key, choice })); } catch (e) { /* ignore */ } };
const endChoice = ref('');
watch(sessionGateKey, (k) => { endChoice.value = readEndChoice(k); }, { immediate: true });

// ---- Boss coach: spoken reactions, focus check-ins, overbooked warning, missed-streak roast (in-app only, respect the Boss voice toggle) ----
const bossReact = (kind, title = '') => { if (voMuted.value || document.hidden) return; speakLive(reactionLine({ kind, title, seed: Date.now() })); };
const onceToday = (k) => { const day = localDateStr(); try { if (localStorage.getItem(k) === day) return false; localStorage.setItem(k, day); } catch (e) { /* ignore */ } return true; };
watch(streakStatus, (st) => { let last = null; try { last = localStorage.getItem('cn.boss.roast'); } catch (e) { /* ignore */ }
  if (shouldRoast(st, localDateStr(), last) && onceToday('cn.boss.roast')) setTimeout(() => bossReact('missed'), 2500); });
const focusSpoken = new Map(); // task key -> Set(marks)
// Lock-screen Live Activity: running OR paused timer (paused = frozen remaining time + "Paused"), points toward today's target and
// time left in the 8-hour day. A new activity per timer session; content updates (pause, points, day) go through updateFocusActivity.
const focusTask = () => (selectedDayRoutine.value || []).find((x) => x && x.timerActive && x.timerEndTime && x.completed !== true);
const focusLiveState = (t) => focusActivityState(t, { ptsDone: shownSessionPts.value, ptsTarget: shownSessionTarget.value || 0, dayEndMs: (eh.running.value && eh.lock.value && eh.lock.value.endMs) || 0,
  appsUnlocked: taskAllow.value && t && taskAllow.value.taskId === widgetTaskId(t) ? taskAllow.value.count || 0 : 0 });
// ---- Per-task app unlock (utils/taskAppUnlock.js; native TaskAllow). Apps a task needs come off the shields while its timer runs and
// re-lock on complete / end early / pause / timer end (natively via the "clingTask" DeviceActivity end, also when the app is killed).
const TASK_APPS_KEY = 'cn.taskApps'; // {taskId: count} (tokens stay native; this only tells the planner which tasks have apps)
const taskAppCounts = ref((() => { try { return JSON.parse(localStorage.getItem(TASK_APPS_KEY) || '{}') || {}; } catch (e) { return {}; } })());
const taskAllow = ref(null); // native active allowance {taskId, untilMs, count} | null
const taskGate = () => { const d = discState.value || {}; const today = localDateStr();
  return strictOn.value && d.bossDate === today && d.bossClearedDate !== today ? { refuse: 'Strict Discipline: clear the boss check-in first, then task apps unlock.' } : {}; };
let taskAppsBusy = false;
const syncTaskApps = async ({ relaunch = false } = {}) => {
  if (!lockAvailable() || taskAppsBusy) return; taskAppsBusy = true;
  try {
    if (relaunch || taskAllow.value === null) { const r = await clingLock.taskApps(); taskAllow.value = (r && r.active) || false; } // native expires a stale one first
    const plan = planTaskUnlock(taskAllow.value || null, selectedDayRoutine.value || [], { appCounts: taskAppCounts.value, gate: taskGate() });
    if (plan.cmd === 'allow') { const r = await clingLock.allowTaskApps(plan.taskId, plan.untilMs); taskAllow.value = r && r.allowed ? { taskId: plan.taskId, untilMs: plan.untilMs, count: r.allowed } : false; }
    else if (plan.cmd === 'end') { await clingLock.endTaskApps(); taskAllow.value = false; }
  } catch (e) { console.warn('task apps', e && e.message); } finally { taskAppsBusy = false; }
};
const detailTaskApps = computed(() => { const t = taskDetail.value; if (!t || !lockAvailable()) return { available: false };
  const id = widgetTaskId(t); const a = taskAllow.value; return { available: true, count: Number(taskAppCounts.value[id]) || 0, active: !!(a && a.taskId === id), untilMs: (a && a.taskId === id && a.untilMs) || 0 }; });
const pickTaskAppsFromDetail = async () => {
  const t = taskDetail.value; if (!t || !lockAvailable()) return; const a0 = await clingLock.requestAuthorization(); if (a0.status !== 'approved') return;
  const id = widgetTaskId(t); const r = await clingLock.pickTaskApps(id); if (!r || !r.saved) return;
  const m = { ...taskAppCounts.value }; if (r.count) m[id] = r.count; else delete m[id]; taskAppCounts.value = m;
  try { localStorage.setItem(TASK_APPS_KEY, JSON.stringify(m)); } catch (e) { /* ignore */ }
  syncTaskApps();
};
onMounted(() => { setTimeout(() => syncTaskApps({ relaunch: true }), 1500); });
const focusTick = () => {
  if (taskAllow.value && taskAllow.value.untilMs <= Date.now()) syncTaskApps({ relaunch: true }); // timer expiry: native already re-locked
  const t = focusTask();
  if (!t) { if (focusLive) { focusLive = false; focusSig = ''; clingNative.endFocusActivity(); } return; }
  const end = new Date(t.timerEndTime).getTime(); const k = `${taskKey(t)}|${t.timerStartedAt || ''}`;
  const st = focusLiveState(t); const sig = focusContentSig(st);
  if (!focusLive || focusLive !== k) {
    focusLive = k; focusSig = sig; clingNative.startFocusActivity(st.title, st.endsAtMs, { ...st, notifId: String(notifId(timerKey(t))) });
  } else if (sig !== focusSig) { focusSig = sig; clingNative.updateFocusActivity(st); }
  if (t.timerPausedAt) return; // no spoken check-ins while paused
  const total = Math.max(1, Math.round((end - new Date(t.timerStartedAt || Date.now()).getTime()) / 60000));
  const spoken = focusSpoken.get(k) || new Set(); const m = dueMark(checkinMarks(total), end - Date.now(), spoken);
  if (m != null) { spoken.add(m); focusSpoken.set(k, spoken); if (!voMuted.value && !document.hidden) speakLive(checkinLine(m, t.title)); }
};
let focusSig = '';
let focusLive = false; let focusIv = null;
onMounted(() => { focusIv = setInterval(focusTick, 15000); });
// Start/end the lock-screen Live Activity the moment a timer starts/stops (any path: timer modal, card, assistant, widget), not on the
// next 15 s poll: ActivityKit only allows Activity.request while the app is in the foreground, so a user who locks the phone right after
// tapping Start used to get no Live Activity (build 36). Also re-check when the app is about to go to the background.
const activeTimerSig = computed(() => { const t = focusTask(); return t ? `${taskKey(t)}|${t.timerEndTime}|${t.timerPausedAt || ''}|${shownSessionPts.value}/${shownSessionTarget.value || 0}|${(eh.lock.value && eh.lock.value.endMs) || 0}` : ''; });
watch(activeTimerSig, () => { try { focusTick(); } catch (e) { console.warn('focus live', e && e.message); } syncTaskApps(); });
watch(() => (selectedDayRoutine.value || []).map((t) => (t && t.completed ? 1 : 0)).join(''), () => { syncTaskApps(); });
watch(() => JSON.stringify(taskAllow.value || null), () => { try { focusTick(); } catch (e) { /* ignore */ } }); // lock-screen "🔓 N apps"
// ---- Lock-screen Pause / Resume / Done (FocusIntents.swift queues {id, kind, taskId, ts} in the App Group) ----
// Done goes through widgetComplete -> toggleTaskCompletion: the same path as completing in-app, so the server and Firestore credit the
// points once (an already-completed task is a no-op). Applied ids are remembered so a re-delivered action never applies twice.
const FOCUS_APPLIED_KEY = 'cn.focus.applied';
let focusDraining = false;
const focusPatchTask = async (taskId, mk) => {
  const i = selectedDayRoutine.value.findIndex((t) => t && widgetTaskId(t) === taskId); if (i < 0) return false;
  const t = { ...selectedDayRoutine.value[i], ...mk(selectedDayRoutine.value[i]) };
  selectedDayRoutine.value.splice(i, 1, t);
  if (t.timerActive && t.timerEndTime) rememberTimer(t, focusScreenKey.value === taskKey(t) || !!(savedFocusTimer() && savedFocusTimer().focusOpen && savedFocusTimer().taskKey === taskKey(t)));
  await saveSelectedDayTasks();
  if (t.timerPausedAt) cancelLocal(timerKey(t)).catch(() => {}); else scheduleTimerDone(t);
  return true;
};
const drainFocusActions = async () => {
  if (!nativeAvailable() || focusDraining || !userId.value || todayIdx.value < 0) return; focusDraining = true;
  try {
    const r = await clingNative.getFocusActions(); const items = (r && r.items) || []; if (!items.length) return;
    if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
    let applied = []; try { applied = JSON.parse(localStorage.getItem(FOCUS_APPLIED_KEY) || '[]'); } catch (e) { applied = []; }
    const out = await reconcileFocusActions({ queue: items, applied: Array.isArray(applied) ? applied : [], getTasks: () => selectedDayRoutine.value || [],
      apply: {
        pause: (id, ts) => focusPatchTask(id, (t) => pausePatch(t, ts)),
        resume: (id, ts) => focusPatchTask(id, (t) => resumePatch(t, ts)),
        done: (id) => widgetComplete(id, 'complete'),
      } });
    try { localStorage.setItem(FOCUS_APPLIED_KEY, JSON.stringify(out.applied)); } catch (e) { /* ignore */ }
    if (out.acked.length) await clingNative.ackFocusActions(out.acked);
    focusTick();
  } catch (e) { console.warn('focus actions', e && e.message); } finally { focusDraining = false; }
};
const onFocusActionsVisible = () => { if (!document.hidden) setTimeout(drainFocusActions, 600); };
watch(userId, (u) => { if (u) setTimeout(drainFocusActions, 1800); });
onMounted(() => { setTimeout(drainFocusActions, 1800); document.addEventListener('visibilitychange', onFocusActionsVisible); });
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onFocusActionsVisible));
const focusOnHide = () => { if (document.visibilityState === 'hidden') { try { focusTick(); } catch (e) { /* ignore */ } } };
onMounted(() => document.addEventListener('visibilitychange', focusOnHide));
onBeforeUnmount(() => document.removeEventListener('visibilitychange', focusOnHide));
onBeforeUnmount(() => { clearInterval(focusIv); });
watch(() => [eh.running.value, isViewingToday.value, (selectedDayRoutine.value || []).length], () => {
  if (!eh.running.value || !isViewingToday.value) return;
  const r = overbooked(selectedDayRoutine.value || [], Math.round(eh.remainingMs.value / 60000));
  if (r.over && onceToday('cn.boss.overbooked')) { error.value = r.line; if (!voMuted.value && !document.hidden) speakLive(r.line); }
});
// ---- Focus mode auto-start + focus lock (src/utils/focusAutoStart.js; iOS Focus filter: ClingIntents.swift ClingFocusFilter) ----
// Auto-start = Profile > Preferences "Auto-start focus" (per device). Triggers: a task's start time arriving while the app is open, and
// the iPhone Focus turning on (queued natively, drained here on launch/foreground). Both start the focus timer only.
// They do not start a lock-in session. That still needs Start / Start Day / Start Session.
let autoFocusBusy = false;
const autoStartFocus = async (reason, { index = -1, minutes = 0, key = '' } = {}) => {
  if (autoFocusBusy || !userId.value || !isViewingToday.value || isShutdown()) return false; autoFocusBusy = true;
  try {
    if (daySession.value.ended) return false; // day already wrapped up: nothing auto-starts
    const list = selectedDayRoutine.value || []; if (lockedFocus(list)) return false;
    const i = index >= 0 ? index : nextFocusIndex(list); const t = list[i]; if (!t) return false;
    if (key) { const f = readList(localStorage, AUTO_FIRED_KEY); writeList(localStorage, AUTO_FIRED_KEY, [...f, key]); }
    const m = minutes || taskMinutes(t);
    selectedTimerTaskIndex.value = i; selectedTimerHours.value = Math.floor(m / 60); selectedTimerMinutes.value = m % 60;
    if ((await startTimer({ lock: true })) === false) return false;
    const line = `Focus started${reason === 'filter' ? ' (iPhone Focus on)' : ''}: “${t.title}” for ${m} min. Locked in until it ends.`;
    showNoteToast(line); if (!voMuted.value && !document.hidden) speakLive(line);
    focusTick(); syncAppLock();
    return true;
  } catch (e) { console.warn('auto focus', e && e.message); return false; } finally { autoFocusBusy = false; }
};
const autoFocusCheck = () => {
  if (!readAutoFocus(localStorage) || !userId.value || !isViewingToday.value || document.hidden) return;
  const d = new Date(); const due = dueAutoFocus(selectedDayRoutine.value || [], { nowMin: d.getHours() * 60 + d.getMinutes(), dayKey: localDateStr(), fired: readList(localStorage, AUTO_FIRED_KEY) });
  if (due) autoStartFocus('scheduled', due);
};
let filterDraining = false;
const drainFocusFilter = async () => {
  if (!nativeAvailable() || filterDraining || !userId.value || todayIdx.value < 0) return; filterDraining = true;
  try {
    const r = await clingNative.getFocusFilter(); const items = (r && r.items) || []; if (!items.length) return;
    const out = reduceFilterEvents(items, { applied: readList(localStorage, FILTER_APPLIED_KEY) });
    writeList(localStorage, FILTER_APPLIED_KEY, out.applied); await clingNative.ackFocusFilter(out.ids);
    if (out.state !== 'on' || !readAutoFocus(localStorage)) return;
    if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
    await autoStartFocus('filter', { minutes: out.minutes });
  } catch (e) { console.warn('focus filter', e && e.message); } finally { filterDraining = false; }
};
// Explicit way out of a locked session: confirm, then the timer stops in place (no points; the task stays open).
const endFocusEarly = async (index) => {
  sfx('timerStop');
  const t = selectedDayRoutine.value[index]; if (!t || !lockedFocus([t])) return;
  if (!window.confirm(`End focus on “${t.title}” early? The timer stops and the task stays open (no points).`)) return;
  selectedDayRoutine.value.splice(index, 1, { ...t, ...endEarlyPatch() });
  if (savedFocusTimer() && savedFocusTimer().taskKey === taskKey(t)) stopFocusTimerRecord();
  await saveSelectedDayTasks().catch((e) => console.warn('end focus not saved:', e));
  cancelLocal(timerKey(t)).catch(() => {}); focusTick(); syncAppLock();
  showNoteToast('Focus ended early.');
};
const focusScreenPause = () => {
  const t = focusScreenTask.value; if (!t) return;
  if (t.focusLock) { showNoteToast(focusLockMessage(t), { error: true }); return; }
  return focusPatchTask(widgetTaskId(t), (row) => pausePatch(row, Date.now()));
};
const focusScreenResume = () => {
  const t = focusScreenTask.value; if (!t || !t.timerPausedAt) return;
  return focusPatchTask(widgetTaskId(t), (row) => resumePatch(row, Date.now()));
};
const focusScreenEnd = async () => {
  const t = focusScreenTask.value; if (!t) { stopFocusTimerRecord(); return; }
  const i = (selectedDayRoutine.value || []).findIndex((x) => sameTask(x, t));
  if (i < 0) { stopFocusTimerRecord(); return; }
  if (t.focusLock) {
    await endFocusEarly(i);
    const still = (selectedDayRoutine.value || []).find((x) => sameTask(x, t));
    if (still && still.timerActive) return;
  } else {
    sfx('timerStop');
    const before = selectedDayRoutine.value[i];
    selectedDayRoutine.value.splice(i, 1, { ...before, ...endEarlyPatch() });
    try { await saveSelectedDayTasks(); }
    catch (e) {
      const j = (selectedDayRoutine.value || []).findIndex((x) => sameTask(x, before));
      if (j >= 0) selectedDayRoutine.value.splice(j, 1, before);
      showNoteToast(writeFailureMessage(e, before.title, 'stop the timer for'), { error: true });
      return;
    }
    cancelLocal(timerKey(before)).catch(() => {}); focusTick(); syncAppLock();
  }
  stopFocusTimerRecord();
};
// Done uses the Home checkbox path (points, streak, vault, timer stop). A failed write stays on this screen.
const focusScreenComplete = async () => {
  if (focusDoneBusy.value) return;
  const t = focusScreenTask.value;
  if (!t) { focusDoneError.value = 'That task is no longer here.'; showNoteToast(focusDoneError.value, { error: true }); stopFocusTimerRecord(); return; }
  const i = (selectedDayRoutine.value || []).findIndex((x) => sameTask(x, t));
  if (i < 0) { focusDoneError.value = 'That task is no longer on this day.'; showNoteToast(focusDoneError.value, { error: true }); return; }
  if (selectedDayRoutine.value[i].completed) { stopFocusTimerRecord(); return; }
  focusDoneBusy.value = true; focusDoneError.value = '';
  try {
    const ok = await toggleTaskCompletion(i);
    if (ok === false) { focusDoneError.value = 'Could not save this task. It is still open.'; return; }
    stopFocusTimerRecord();
  } catch (e) {
    const msg = writeFailureMessage(e, t.title, 'complete');
    focusDoneError.value = msg;
    showNoteToast(msg, { error: true });
  } finally { focusDoneBusy.value = false; }
};
const focusScreenToggle = (id) => {
  const t = focusScreenTask.value; if (!t || !id) return;
  const i = (selectedDayRoutine.value || []).findIndex((x) => sameTask(x, t));
  if (i < 0) return;
  onSubtaskPatch(i, selectedDayRoutine.value[i], { subtasks: toggleSubtask(subtasksOf(selectedDayRoutine.value[i]), id) });
};
const focusScreenSetMode = async (on) => {
  const next = !!on; const prev = focusModeOn.value;
  focusModeRev += 1; focusModeOn.value = next;
  try { await saveFocusMode({ store: localStorage, uid: userId.value, on: next, write: saveUserFields }); if (!next) dismissFocusScreen(); }
  catch (e) { focusModeOn.value = prev; writeFocusModeCache(localStorage, userId.value, prev); console.warn('focus mode', e && e.message); }
};
// Locked in: Home can't be left (sign-out still works); coming back to the app says what you are locked into.
onBeforeRouteLeave((to) => {
  const lk = lockedFocus(selectedDayRoutine.value || []); if (!lk || /^\/(login|welcome)/.test(to.path || '')) return true;
  showNoteToast(focusLockMessage(lk), { error: true }); return false;
});
const onAutoFocusVisible = () => {
  if (document.hidden) return;
  const lk = lockedFocus(selectedDayRoutine.value || []); if (lk) showNoteToast(focusLockMessage(lk));
  setTimeout(() => { drainFocusFilter(); autoFocusCheck(); }, 1000);
};
let autoFocusIv = null;
onMounted(() => { autoFocusIv = setInterval(autoFocusCheck, 20000); setTimeout(() => { drainFocusFilter(); autoFocusCheck(); }, 2500); document.addEventListener('visibilitychange', onAutoFocusVisible); });
onBeforeUnmount(() => { clearInterval(autoFocusIv); document.removeEventListener('visibilitychange', onAutoFocusVisible); });
watch(() => [userId.value, (selectedDayRoutine.value || []).length], () => setTimeout(autoFocusCheck, 1500));
// ---- App lock (Screen Time shield) ----
const lockUnlockedDay = ref((() => { try { const p = JSON.parse(localStorage.getItem(PENALTY_KEY) || '[]'); return p.length ? p[p.length - 1].day : ''; } catch (e) { return ''; } })());
// Startup: the account's Firestore penalties win (another device may have unlocked); localStorage is the offline fallback.
// Penalties booked offline are uploaded, and the merged list is written back locally.
const syncLockPenalties = async (remote) => {
  if (!userId.value) return; let local = []; try { local = JSON.parse(localStorage.getItem(PENALTY_KEY) || '[]'); } catch (e) { /* ignore */ }
  const { merged, toPush } = mergePenalties(local, remote, userId.value);
  try { localStorage.setItem(PENALTY_KEY, JSON.stringify(merged.map((p) => ({ ...p, uid: userId.value })))); } catch (e) { /* ignore */ }
  lockUnlockedDay.value = lastPenaltyDay(merged);
  if (toPush.length) { try { await setDoc(doc(db, 'streaks', userId.value), { lockPenalties: arrayUnion(...toPush) }, { merge: true }); } catch (e) { console.warn('penalty sync', e && e.message); } }
};
// ---- B44 strict boss mode (opt-in; simple = unchanged behaviour) ----
const bossMode = ref('simple'); const emergencyOn = ref(true); const goalOverride = ref(null); const todayMood = ref('');
const isStrictMode = computed(() => bossMode.value === 'strict');
const gp = ref(GP.normPlan({})); const gpBreak = ref(null); const gpBreakLog = ref([]); const gpLog = ref({}); const gpPenalty = ref(null); const gpLoaded = ref(false);
const gpOn = computed(() => isStrictMode.value && strictAllowed.value); // game plan, points penalties and breaks are Pro
// The progress card and the shield use the same sessionGoal pair (points finished inside this session, against the
// target on the card). A baseline taken after the work must not leave the shield up while the card shows the goal met.
const cardPointsOf = (t) => (gpOn.value ? GP.sizePoints(t, chipValues(t).minutes) : chipValues(t).points);
const todayCardPts = computed(() => cardAward(isViewingToday.value ? (bucketDayTasks.value || []) : [], cardPointsOf));
const sessionCardPts = computed(() => {
  const l = eh.lock.value;
  if (!isViewingToday.value || !eh.running.value || !l || !(Number(l.startMs) > 0)) return null;
  const end = Number(l.endMs) > Number(l.startMs) ? Number(l.endMs) : Number.POSITIVE_INFINITY;
  const frozen = displayedSessionGoal(l, 0);
  return sessionGoal(todayTasksForTarget.value || [], { n: 1, sessions: 1, startMs: Number(l.startMs), endMs: end, goal: frozen }, cardPointsOf).earned;
});
const shownCardPts = computed(() => (sessionCardPts.value == null ? todayCardPts.value : sessionCardPts.value));
// Null when no session is on the card. Otherwise the same earned/required pair the card prints.
const shieldFromCard = () => {
  if (sessionCardPts.value == null) return null;
  const earned = Number(sessionCardPts.value) || 0;
  const required = Number(shownSessionTarget.value) || 0;
  return { earned, required, met: sessionUnlock({ sessionEarned: earned, sessionRequired: required }) };
};
const sessionMetNow = () => { const card = shieldFromCard(); return !!(card && card.met); };
// Guideline 5.6.3: never request a rating on first launch, onboarding, or a home-load timer.
// Only after a later positive moment (full 8-task session just met, or Boss vault app just unlocked).
const offerAppReview = (reason) => {
  const u = auth.currentUser;
  if (!u) return;
  import('@/utils/appReview').then((m) => m.maybeRequestReview(u.uid, { reason, onboardingComplete: true })).catch(() => {});
};
watch(() => sessionMetNow(), (met, was) => { if (met && was === false) offerAppReview('session_complete'); });
const sessionRunning = computed(() => !!eh.running.value);
const showEndPrompt = computed(() => endPrompt({ met: sessionMetNow(), running: sessionRunning.value, sessionKey: sessionGateKey.value, choice: endChoice.value }).show);
watch(gpOn, (on) => { GP.setSizeMode(on); if (!on) GP.setQuietWindows([]); }, { immediate: true });
const gpLoad = (d) => {
  gp.value = GP.normPlan(d && d.gamePlan, d && d.onboarding && d.onboarding.wakeTime);
  if (lockAvailable()) clingLock.setShieldFriend(gp.value.friendUnlock).catch(() => {}); // shield text follows the toggle
  gpBreak.value = gpBreakPick(d && d.gpBreak);
  gpBreakLog.value = Array.isArray(d && d.gpBreakLog) ? d.gpBreakLog : []; gpLogLocal();
  gpLog.value = (d && d.gpLog) || {}; gpPenalty.value = (d && d.gpPenalty) || null; gpLoaded.value = true;
  // First run: this week counts as reviewed, so the review first appears at the next review time.
  if (gpOn.value && !(d && d.gamePlan && d.gamePlan.lastReview)) { gp.value = { ...gp.value, lastReview: GP.reviewKey(gp.value, Date.now()) }; gpSave(); }
};
const gpSave = () => saveBossField({ gamePlan: { ...gp.value } });
const gpLate = computed(() => { GP.setSessionWindow(eh.lock.value); return null; }); // anchors the game plan day to the session the user started (no fixed day start)
const gpPhase = computed(() => GP.phaseAt(gp.value, nowTick.value, gpBreak.value, gpLate.value));
// Earned breaks: each finished focus session banks gp.breakMin; the user takes it from the slim line ("Take break"),
// which lifts the shield for exactly that long, then restores the shield that was up before (same apps, same until).
// State lives on users/{uid}.gpBreak and this device (cn.gp.break) so a restart after expiry still relocks.
const GP_BREAK_KEY = 'cn.gp.break';
const gpBreakPick = (remote) => { const k = GP.dayWindow(gp.value).dayKey; let loc = null; try { loc = JSON.parse(localStorage.getItem(GP_BREAK_KEY) || 'null'); } catch (e) { /* ignore */ }
  const a = GP.normBreak(remote, k); const b = GP.normBreak(loc && userId.value && loc.uid === userId.value ? loc : null, k); return (b.used > a.used || (b.used === a.used && b.relocked && !a.relocked)) ? b : a; };
// The device copy carries the uid: a break saved before login (or by another account on this phone) is never picked up.
const gpBreakSave = (b) => { gpBreak.value = b; try { localStorage.setItem(GP_BREAK_KEY, JSON.stringify({ ...b, uid: userId.value || '' })); } catch (e) { /* ignore */ } saveBossField({ gpBreak: b }); };
// Numbered breaks (GP.BREAK_RULES): progress today = done/total tasks + points + breaks already taken (gpBreak.n or the log).
// Per-session points: each session has its own target (sum of its tasks' points) and counts only points earned inside it.
const gpSessions = computed(() => (gpOn.value ? SP.sessionsOf(gp.value, todayTasksForTarget.value || [], nowTick.value, { estMinutes: gpEst }) : []));
// The session that judges points now: inside the day's session windows and with tasks of its own. A session with no tasks
// (target 0) or a late session run after the close (e.g. session 2 started from the shutdown at 9 PM) falls back to the day bar,
// so an empty session never reads as "goal met" (no shield drop) and late points still show.
const liveSession = (list, nowMs) => { if (!list.length || nowMs >= list[list.length - 1].endMs) return null; const s = SP.currentSession(list, nowMs); return s && s.target > 0 ? s : null; };
const gpSession = computed(() => liveSession(gpSessions.value, nowTick.value));
// (the old per-session 2 h grace lock is replaced by the missed-goal app lock, appLockDebt: see syncAppLock)
// Defined before gpProg (which reads them): a computed read during setup must not hit a later const (TDZ).
const gpEst = (t) => chipValues(t).minutes;
const gpPenaltyToday = computed(() => (gpPenalty.value && gpPenalty.value.day === gpPhase.value.dayKey ? Number(gpPenalty.value.points) || 0 : 0));
const gpEarned = computed(() => GP.earnedPoints(todayTasksForTarget.value, { closeMs: GP.pointsCloseMs(gpPhase.value.closeMs, eh.running.value ? eh.lock.value : null), estMinutes: gpEst, penalty: gpPenaltyToday.value }));
const gpGoal = computed(() => GP.dailyGoal({ history: GP.historyFrom(gpLog.value, gpPhase.value.dayKey), load: GP.plannedLoad(todayTasksForTarget.value, gpEst), min: gp.value.minGoal }));
const gpProg = computed(() => { const l = todayTasksForTarget.value || []; return { done: l.filter((t) => t && t.completed).length, total: l.length, points: gpEarned.value.points, // breaks: DAY points (GP.BREAK_RULES), not session points
  taken: GP.breaksOn(gpBreakLog.value, GP.dayWindow(gp.value).dayKey).count,
  goal: gpSession.value ? gpSession.value.target : (gpGoal.value && gpGoal.value.goal) || 0, earned: gpSession.value ? gpSession.value.earned : gpEarned.value.points }; });
const gpBankFull = computed(() => (gpOn.value ? GP.breakBank(gp.value, gpBreak.value, nowTick.value, gpProg.value) : { balance: 0, status: GP.breakStatus(gpProg.value) }));
const gpBank = computed(() => gpBankFull.value.balance);
const gpBreakStatus = computed(() => gpBankFull.value.status);
// Eligibility guard (login, cold start, resume, notification Take break while closed): progress is only judged once today's
// tasks and the plan are loaded; a running break that is not earned under BREAK_RULES is ended at once and the shield restored.
const gpProgKnown = computed(() => gpOn.value && gpLoaded.value && isViewingToday.value && !isLoading.value);
const gpBreakOk = (b = gpBreak.value, now = Date.now()) => !gpProgKnown.value || GP.breakEarned(gp.value, b, now, gpProg.value);
const gpVoidBreak = async () => {
  const b = gpBreak.value; const now = Date.now(); if (!gpProgKnown.value || !GP.breakActive(b, now) || gpBreakOk(b, now)) return false;
  if (lockAvailable()) await clingLock.endBreak(); else cancelLocal(`gp:breakend:${b.day}:${b.used}`);
  gpBreakSave({ ...b, endMs: now, voided: true }); nowTick.value = now; return true;
};
// The 🎁 on the game plan line: a break can be taken now (unlocked, none running, day not closed). The checklist never blocks it.
const gpGift = computed(() => gpBank.value > 0 && !['break', 'closed'].includes(gpPhase.value.phase));
// Break history (users/{uid}.gpBreakLog; the shutdown recap reads the local copy cn.gp.breakLog).
const gpLogLocal = () => { try { localStorage.setItem('cn.gp.breakLog', JSON.stringify(gpBreakLog.value)); } catch (e) { /* ignore */ } };
const gpLogAdd = (entries) => { let l = gpBreakLog.value; for (const e of entries) l = GP.addBreakLog(l, e); gpBreakLog.value = l; gpLogLocal(); saveBossField({ gpBreakLog: l }); };
// Breaks the user took from the notification's Take break action while the app was closed: book them once (used + history).
const gpBreakReconcile = async () => {
  if (!lockAvailable() || !gpLoaded.value) return null; const r = await clingLock.breakState();
  if (r && Array.isArray(r.taken) && r.taken.length) { const k = GP.dayWindow(gp.value).dayKey; const x = applyTaken(GP.normBreak(gpBreak.value, k), r.taken, k, localYMDOf); gpBreakSave(x.b); gpLogAdd(x.log); }
  return r;
};
const localYMDOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const gpTakeBreak = async () => {
  const now = Date.now(); let prior = null;
  if (lockAvailable()) { const st = await clingLock.status(); prior = { locked: !!st.locked && !(Number(st.until) > 0 && Number(st.until) <= now), until: Number(st.until) || 0, label: st.label || '' }; }
  const b = GP.takeBreak(gp.value, gpBreak.value, now, prior, gpProg.value); if (!b) return;
  gpBreakSave(b); hardLocked.value = false; nowTick.value = Date.now(); gpLogAdd([b.last]);
  if (lockAvailable()) {
    // Lift EVERY shield (lock-in + per-app locks) for exactly the break; ClingLockMonitor re-locks at the end, app closed or not,
    // and the native side schedules "Break's over" at the end (cancelled if the break is ended early).
    const r = await clingLock.startBreak(b.endMs, b.last.min);
    if (r && r.started) { gpBreakSave({ ...b, native: 'break' }); return; }
    lockOn = null; await clingLock.stopLock(); // older build without startBreak: previous path (lock-in only, re-lock on open)
    if (prior && prior.locked && prior.until - b.endMs >= 15 * 60000 && b.endMs - now > 60000) {
      const r2 = await clingLock.scheduleLock({ startMs: b.endMs, untilMs: prior.until, key: `gpbreak${b.day.replace(/-/g, '')}${b.used}` });
      gpBreakSave({ ...b, native: !!(r2 && r2.monitor === 'ok') });
    }
  }
  scheduleLocal(`gp:breakend:${b.day}:${b.used}`, { title: "Break's over", body: 'Your apps are locked again, same as before the break.', at: new Date(b.endMs), route: '/home', type: 'gp' });
};
// Break indicator: popup when a break becomes available -> tap/dismiss collapses it into the side pill; countdown while running.
const bkSeen = ref((() => { try { return JSON.parse(localStorage.getItem(BI.SEEN_KEY) || 'null'); } catch (e) { return null; } })());
const bkMode = computed(() => BI.indicatorMode({ available: gpGift.value, running: gpPhase.value.phase === 'break' && GP.breakActive(gpBreak.value, nowTick.value), n: gpBreakStatus.value.n, day: gpPhase.value.dayKey, seen: bkSeen.value }));
const bkLeft = computed(() => BI.fmtLeft((gpBreak.value && gpBreak.value.endMs) - nowTick.value));
let bkIv = null; watch(() => bkMode.value === 'running', (on) => { clearInterval(bkIv); bkIv = on ? setInterval(() => { nowTick.value = Date.now(); }, 1000) : null; }, { immediate: true });
onBeforeUnmount(() => clearInterval(bkIv));
const bkDemo = ref(null); // local e2e screenshots only (emulator builds)
if (process.env.VUE_APP_FIREBASE_EMULATORS === '1') window.__bkDemo = (v) => { bkDemo.value = v; };
const bkCollapse = () => { if (bkDemo.value) { bkDemo.value = { ...bkDemo.value, mode: 'pill' }; return; } bkCollapse2(); };
const bkCollapse2 = () => { bkSeen.value = BI.collapse(gpPhase.value.dayKey, gpBreakStatus.value.n); try { localStorage.setItem(BI.SEEN_KEY, JSON.stringify(bkSeen.value)); } catch (e) { /* ignore */ } };
const gpHistory = computed(() => GP.fmtBreakLog(gpBreakLog.value));
// End a break early: native re-locks now and cancels "Break's over"; the unused minutes are not refunded (the break was taken).
const gpEndBreak = async () => {
  const b = gpBreak.value; if (!b || !(b.endMs > Date.now())) return;
  if (lockAvailable() && b.native === 'break') await clingLock.endBreak(); else cancelLocal(`gp:breakend:${b.day}:${b.used}`);
  gpBreakSave({ ...b, endMs: Date.now() }); nowTick.value = Date.now(); syncAppLock();
};
// On expiry (live tick, foreground or launch): restore exactly the prior shield, then mark the break used up.
const gpBreakRelock = async (st) => {
  const b = gpBreak.value; const rp = GP.relockPlan(b, Date.now()); if (!rp) return st;
  if (b.native === 'break') { await gpBreakReconcile(); gpBreakSave({ ...b, relocked: true }); return clingLock.status(); } // monitor re-locked (breakState re-locks a missed end)
  if (rp.untilMs && !(st.locked && Number(st.until) >= rp.untilMs - 1000)) { lockOn = rp.untilMs; await clingLock.startLock(rp.untilMs, rp.label || 'ClingNote lock-in'); }
  gpBreakSave({ ...b, relocked: true }); return clingLock.status();
};
watch(() => gpBreak.value && gpBreak.value.endMs && !gpBreak.value.relocked && nowTick.value >= gpBreak.value.endMs, (v) => { if (v) syncAppLock(); });
watch(gpLoaded, (v) => { if (v) syncAppLock(); });
const onAppLockChanged = () => syncAppLock(); // Settings "Locked apps" saved a new selection
onMounted(() => window.addEventListener('cling:applock-changed', onAppLockChanged)); onBeforeUnmount(() => window.removeEventListener('cling:applock-changed', onAppLockChanged));
if (process.env.VUE_APP_FIREBASE_EMULATORS === '1') window.__gpBreakEnd = (ms) => { if (gpBreak.value) gpBreakSave({ ...gpBreak.value, endMs: ms }); }; // local e2e hook only
// Same number the session baseline subtracts. Coach uses size points and the close window. Simple mode uses the card chip.
// Defined after gpEarned so the first read is not a TDZ error. confirmDayStart calls it only after setup.
const awardOfList = (tasks) => (gpOn.value && isViewingToday.value
  ? GP.earnedPoints(tasks || [], { closeMs: GP.pointsCloseMs(gpPhase.value.closeMs, eh.running.value ? eh.lock.value : null), estMinutes: (t) => chipValues(t).minutes, penalty: gpPenaltyToday.value }).points
  : dayAward(tasks, (t) => chipValues(t).points));
preStartAward = (lock) => {
  const start = Number(lock && lock.startMs) || 0;
  if (!(start > 0)) return 0;
  const prior = (selectedDayRoutine.value || []).filter((t) => {
    const ms = doneAtMs(t);
    return Number.isFinite(ms) && ms > 0 && ms < start;
  });
  return awardOfList(prior);
};
watch(() => awardOfList(selectedDayRoutine.value), (v) => { pointsAccumulated.value = v; }, { immediate: true });
const gpGoalWhy = computed(() => { const g = gpGoal.value; return g.from === 'history' ? `90% of your 2-week median, capped at today's ${g.load} pts planned, never under ${g.min}.` : `80% of today's ${g.load} pts planned (needs 3 logged days for the 2-week median), never under ${g.min}.`; });
const loadBossPrefs = () => loadUserDoc().then((d) => { const day = localDateStr(); bossMode.value = normBossMode(d && d.bossMode); emergencyOn.value = emergencyAllowed(d); gpLoad(d);
  goalOverride.value = d && d.pointsGoal && d.pointsGoal.day === day ? d.pointsGoal : null; todayMood.value = d && d.mood && d.mood.day === day ? d.mood.id : '';
  if (focusModeRev === 0) { focusModeOn.value = focusModeFromDoc(d); writeFocusModeCache(localStorage, userId.value, focusModeOn.value); }
}).catch(() => {});
onMounted(loadBossPrefs);
const effWakeAuto = computed(() => wakeAutoOn({ mode: bossMode.value, wakeAuto: lockIn.value.wakeAuto, dayKey: localDateStr(), offDates: offDates.value, skipDate: lockIn.value.skipDate }));
const strictGoal = computed(() => (gpOn.value ? (goalOverride.value && Number(goalOverride.value.value) > 0 ? Math.round(Number(goalOverride.value.value)) : gpGoal.value.goal) : goalFor(todayTasksForTarget.value, goalOverride.value)));
const tasksDoneToday = computed(() => (todayTasksForTarget.value || []).filter((t) => t && t.completed).length);
// Every countable task of today finished (pending / won't do don't count): unlock rule at the end, whatever the goal floor or penalties say.
const allTasksDone = computed(() => { const l = (todayTasksForTarget.value || []).filter((t) => t && t.status !== 'pending' && t.status !== 'wontdo'); return l.length > 0 && l.every((t) => t.completed); });
const STRICT_KEY = 'cn.strict.day'; // { day, goalAt, claimedAt, dayEndMs } (this device)
const readStrictDay = () => { try { const v = JSON.parse(localStorage.getItem(STRICT_KEY) || 'null'); return v && v.day === localDateStr() ? v : { day: localDateStr(), goalAt: 0, dayEndMs: 0 }; } catch (e) { return { day: localDateStr(), goalAt: 0, dayEndMs: 0 }; } };
const writeStrictDay = (v) => { try { localStorage.setItem(STRICT_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ } };
const strictState = ref(null);
const strictReadyMin = ref(0); // goal met: earned screen time banked until the user starts it
// Coach sessions bank their own window (claimedAtBy[session]): a window claimed in the morning must not leave the afternoon 'relocked'.
const claimScreenTime = () => { const sd = readStrictDay(); if (!strictReadyMin.value) return; const ss = gpOn.value ? liveSession(gpSessions.value, Date.now()) : null;
  if (ss || liveDebtSession()) { const sk = strictSessionKey(ss); const by = sd.claimedAtBy || {}; if (by[sk]) return; writeStrictDay({ ...sd, claimedAtBy: { ...by, [sk]: Date.now() } }); }
  else { if (sd.claimedAt) return; writeStrictDay({ ...sd, claimedAt: Date.now() }); }
  strictReadyMin.value = 0; syncAppLock(); };
const firstNameForBoss = computed(() => String((auth.currentUser && auth.currentUser.displayName) || '').split(' ')[0]);
const saveBossField = async (fields) => { if (!userId.value) return; try { await setDoc(doc(db, 'users', userId.value), fields, { merge: true }); } catch (e) { console.warn('boss pref', e && e.message); } };
const setMood = (id) => { todayMood.value = id; saveBossField({ mood: { day: localDateStr(), id } }); showRepeatToast(moodReply(id, strictGoal.value)); };
const setGoal = (v) => { goalOverride.value = { day: localDateStr(), value: Number(v) }; saveBossField({ pointsGoal: { day: localDateStr(), value: strictGoal.value } }); };
let strictNoteSig = '';
const strictPlan = (st) => {
  const sd = readStrictDay();
  // Coach mode: the shield judges the CURRENT session (its own target and in-session points, same math as the server), not the whole day.
  // A running session with a frozen goal (every mode): its own goal and the points earned after its Start, keyed by session.
  const ss = gpOn.value ? liveSession(gpSessions.value, Date.now()) : null; const ls = liveDebtSession(); const frozen = !!(ls && ls.frozen);
  // This session's bar is points earned after its start, against the target frozen from the tasks still left. The daily total stays on the account and does not open this session.
  const gate = captureSessionGate();
  const card = shieldFromCard();
  const ended = !eh.running.value && endedGoalMet(eh.lock.value, Date.now());
  const dayEarned = Math.max(0, Number(pointsAccumulated.value) || 0);
  const earnedAtStart = gate ? gate.earned : dayEarned;
  const openNow = ended || (card ? card.met : !!(gate && sessionUnlock({ dayEarned, earnedAtStart, sessionRequired: gate.target })));
  const sessionEarned = Math.max(0, dayEarned - earnedAtStart);
  const sess = eh.lock.value && eh.lock.value.session;
  const earned = ended ? Number(sess && sess.earned != null ? sess.earned : eh.lock.value.earned) || 0 : (card ? card.earned : (gate ? (openNow ? gate.target : sessionEarned) : (frozen ? ls.earned : ss ? ss.earned : dayEarned)));
  const dayRequired = ended ? Number(sess && sess.target) || Number(eh.lock.value && eh.lock.value.target) || 0 : (card ? card.required : (gate ? gate.target : 0));
  const goal = ended ? dayRequired : (card ? card.required : (gate ? gate.target : (frozen ? ls.target : ss ? ss.target : strictGoal.value)));
  if (eh.running.value && eh.lock.value && eh.lock.value.endMs) sd.dayEndMs = eh.lock.value.endMs;
  const keyed = !!(ss || ls); const sk = keyed ? strictSessionKey(ss) : ''; if (keyed) sd.goalAtBy = sd.goalAtBy || {};
  const goalAt = keyed ? sd.goalAtBy[sk] || 0 : sd.goalAt;
  if (!goalAt && goal > 0 && earned >= goal) { if (keyed) sd.goalAtBy[sk] = Date.now(); else sd.goalAt = Date.now(); }
  writeStrictDay(sd);
  const allDone = dayRequired > 0 ? false : (frozen ? false : ss ? ss.total > 0 && ss.done >= ss.total : allTasksDone.value);
  let r = strictShield({ running: eh.running.value, dayEndMs: sd.dayEndMs, goal, earned, tasksDone: tasksDoneToday.value, goalAt: keyed ? sd.goalAtBy[sk] || 0 : sd.goalAt, claimedAt: (keyed ? (sd.claimedAtBy || {})[sk] : sd.claimedAt) || 0, selectionCount: st.selectionCount || 0, allDone,
    enabled: lockEnabled(), unlockedToday: lockUnlockedDay.value === localDateStr(), offDay: (offDates.value || []).includes(localDateStr()) });
  if (gpOn.value) { // game plan: optional friend-approved unlock window wins (only when enabled); otherwise social apps stay locked until the morning checklist is done
    if (gp.value.friendUnlock && gpUnlock.value.untilMs > Date.now()) r = { ...r, want: false, phase: 'friend' };
    else if (GP.breakActive(gpBreak.value, Date.now()) && gpBreakOk()) r = { ...r, want: false, phase: 'break' };
    else if (!r.want && checklistMayRelock(r) && gpGate.value && lockEnabled() && (st.selectionCount || 0) > 0 && lockUnlockedDay.value !== localDateStr()) r = { ...r, want: true, untilMs: gpPhase.value.closeMs, phase: 'checklist' };
  }
  strictState.value = r; strictReadyMin.value = r.phase === 'ready' ? r.windowMin : 0;
  if (sd.dayEndMs) { const n = dayEndNote({ earned, goal, tasksDone: tasksDoneToday.value }); const sig = JSON.stringify([sd.dayEndMs, n.title, r.unlockEndMs]);
    if (sig !== strictNoteSig) { strictNoteSig = sig;
      if (sd.dayEndMs > Date.now()) scheduleLocal(`strict:dayend:${sd.day}`, { title: n.title, body: n.body, at: new Date(sd.dayEndMs), route: '/home', type: 'strict' });
      if (r.unlockEndMs > Date.now()) scheduleLocal(`strict:relock:${sd.day}`, { title: 'Earned time is up', body: 'Your screen time window ended, so your apps are locked again.', at: new Date(r.unlockEndMs), route: '/home', type: 'strict' }); } }
  return r;
};
// Native half of the missed-goal lock, for every user (not just Coach): iOS holds the shield past a short session's end with the app
// closed or force-quit (DebtHold, DeviceActivity "clingDebt"), and only a later session reaching its goal clears it (debtHoldPlan).
let holdSig = '';
const syncDebtHold = async (p) => {
  const plan = p || { action: 'none' };
  const sig = JSON.stringify(plan); if (sig === holdSig) return; holdSig = sig;
  if (plan.action === 'arm') { const r = await clingLock.armDebtHold(plan); if (!r || r.monitor !== 'ok') { holdSig = ''; console.warn('[clingLock] armDebtHold', r && r.monitor); } }
  else if (plan.action === 'clear') await clingLock.clearDebtHold();
};
// The running session's own goal for the missed-goal lock (same math + tasks as the server's sessionGrace).
// Only points earned after the session's Start count; a lock with a frozen goal record (l.goal) is judged on lock.target.
const liveDebtSession = () => { const l = eh.lock.value; if (!eh.running.value || !l || !l.startMs) return null;
  const sessions = Number(gp.value && gp.value.sessions) === 1 ? 1 : 2; const frozen = displayedSessionGoal(l, 0);
  const g = sessionGoal(todayTasksForTarget.value || [], { n: Math.min((Number(l.index) || 0) + 1, sessions), sessions, startMs: l.startMs, endMs: l.endMs, goal: frozen });
  return { sessionKey: `${l.dayKey}#${Number(l.index) || 0}`, startMs: l.startMs, endMs: l.endMs, target: g.target, earned: g.earned, done: g.done, frozen }; };
// Per-session key for the local goal / claim stamps: `${dayKey}#${index}` (the session), plus `s${n}` for a Coach window inside it.
const strictSessionKey = (ss) => { const l = eh.lock.value; const base = l && l.dayKey ? `${l.dayKey}#${Number(l.index) || 0}` : (ss ? ss.dayKey : localDateStr()); return ss ? `${base}s${ss.n}` : base; };
// Debt paid: drop the native hold, plus any legacy Coach-mode "grace{day}s{n}" scheduled lock left by an older build.
const debtPaidNative = (sessionKey = '') => { const day = String(sessionKey).split('#')[0].replace(/-/g, '');
  holdSig = ''; clingLock.clearDebtHold().catch(() => {});
  if (day) for (const n of [1, 2]) clingLock.cancelScheduledLock({ key: `grace${day}s${n}` }).catch(() => {}); };
const lockEnabled = () => { try { return localStorage.getItem(LOCK_PREF) === '1'; } catch (e) { return false; } };
let lockOn = null;
const hardLocked = ref(false); // shield up now: the sergeant menu shows Emergency unlock
// Goal met: write the App Group flag and release every vault app until local midnight.
// stopLock is inside markGoalRelease, so a break ending or a force-quit cannot put the shield back.
const persistGoalRelease = async () => {
  if (!lockAvailable() || !sessionMetNow()) return;
  const l = eh.lock.value;
  const day = localDateStr();
  const untilMs = releaseUntilMs(Date.now(), true);
  const session = (l && l.startMs) ? `${l.dayKey || ''}#${Number(l.index) || 0}:${l.startMs}` : sessionGateKey.value;
  await clingLock.markGoalRelease({ day, untilMs, session });
  const ids = (gpVault.value && gpVault.value.items || []).map((a) => a && a.id).filter(Boolean);
  if (ids.length) await clingLock.allowVaultApps(ids, untilMs);
  lockOn = null; hardLocked.value = false;
};
// Session ended by hand (End session / Give up): the same native release as a met goal (every shield down, kept after a
// force-quit, cleared by the next session Begin or local midnight), without the goal check. The missed-goal hold is dropped.
const persistEndRelease = async () => {
  if (!lockAvailable()) return;
  const rel = readRelease(localStorage, localDateStr()); if (!rel) return;
  holdSig = ''; await clingLock.clearDebtHold().catch(() => {});
  await clingLock.markGoalRelease({ day: localDateStr(), untilMs: releaseUntilMs(Date.now(), true), session: rel.key });
  lockOn = null; hardLocked.value = false;
};
const syncAppLock = async () => {
  captureSessionGate();
  if (!lockAvailable()) return;
  await relockVaultForSession(); // a new lock-in drops earlier vault purchases before this sync can re-allow them
  let st = await clingLock.status();
  if (gpOn.value && gpLoaded.value) { await gpBreakReconcile(); if (await gpVoidBreak()) st = await clingLock.status(); st = await gpBreakRelock(st); }
  if (holdLockAction(gpBreak.value, Date.now()) && gpBreakOk()) { hardLocked.value = false; if (sessionMetNow()) await persistGoalRelease(); return; } // break lifts shields; a met goal must stay open when the break ends, app killed or not
  // Expired shield / app locks are cleared on open or foreground whichever day is shown (labeledApps drops expired entries natively).
  // ...then carry on in the same sync (refreshed status), so a new session's shield goes up now instead of on the next open.
  if (st.locked && Number(st.until) > 0 && Number(st.until) <= Date.now()) { lockOn = null; await clingLock.stopLock(); clingLock.labeledApps(); st = await clingLock.status(); }
  clingLock.labeledApps();
  if (!isViewingToday.value) return;
  gpAuthCheck(st);
  const sp = isStrictMode.value ? strictPlan(st) : null;
  // The running card, or the ended session's own result. A met session stays open through the wait
  // for the next one. A missed session keeps the missed-goal hold, including across a relaunch.
  const decision = decideShield({
    now: Date.now(), enabled: lockEnabled(), selectionCount: st.selectionCount || 0,
    unlockedToday: lockUnlockedDay.value === localDateStr(), onBreak: !!(sp && sp.phase === 'break'), friend: !!(sp && sp.phase === 'friend'),
    running: !!eh.running.value, endMs: sp ? sp.untilMs : (eh.lock.value && eh.lock.value.endMs) || 0,
    strictWant: sp ? sp.want : null, lock: eh.lock.value, card: shieldFromCard(), gate: captureSessionGate(),
    dayEarned: Math.max(0, Number(pointsAccumulated.value) || 0), debt: eh.appLockDebt.value, known: !!eh.debtKnown.value,
    focusLocked: lockedFocus(selectedDayRoutine.value || []), native: st,
    released: releasedFor(readRelease(localStorage, localDateStr()), eh.lock.value, !!eh.running.value),
  });
  if (decision.debtCleared) { clearDebtLocal(decision.debtKey); debtPaidNative(decision.debtKey); eh.reportProgress(); }
  await syncDebtHold(decision.hold);
  const act = decision.action; const endMs = decision.endMs;
  hardLocked.value = !!decision.want;
  if (decision.released) await persistEndRelease();
  else if (decision.openNow) await persistGoalRelease();
  else if (act === 'start') {
    lockOn = endMs; const r = await clingLock.startLock(endMs, decision.focus ? 'ClingNote focus' : 'ClingNote lock-in');
    console.info('[clingLock] startLock', r && r.monitor);
    if (r && r.monitor && r.monitor !== 'ok') { lockOn = null; error.value = "App lock couldn't be scheduled, so apps stay unlocked for now."; }
  } else if (act === 'stop') { lockOn = null; await clingLock.stopLock(); }
  else if (decision.want) lockOn = endMs;
  scheduleLaterLocks(st);
  syncWakeLock(st);
  syncVault();
};
// Points vault (src/utils/pointsVault.js): the day's points open apps whose price they have reached, least used first.
// A user report prices a selected app from that report's exact minutes. Threshold buckets stay separate and do not fill a missing report row.
// Reaching a price opens that app while the session or a focus timer is running. Points are not spent. Every 10 pts = 5 min of shared app time.
// Never while a missed-goal lock is unpaid. The report stays on this device.
// Tasks completed in the running session (else today) -> the N/8 cheer on the completion celebration.
const sessionTasksDone = computed(() => { const l = eh.running.value && eh.lock.value; const list = (todayTasksForTarget.value || []).filter((t) => t && t.completed);
  if (!l) return list.length; return list.filter((t) => { const c = Date.parse(t.completedAt || ''); return c >= l.startMs && c < l.endMs; }).length; });
const VAULT_WIN_KEY = 'cn.vault.windows.v1';
const vaultLoad = () => { try { const v = JSON.parse(localStorage.getItem(VAULT_WIN_KEY) || '{}'); return v && v.day === localDateStr() ? v.windows || [] : []; } catch (e) { return []; } };
const vaultWindows = ref(vaultLoad()); const vaultData = ref({ days: {}, apps: [] }); const vaultNow = ref(Date.now());
const vaultSave = (w) => { vaultWindows.value = w; try { localStorage.setItem(VAULT_WIN_KEY, JSON.stringify({ day: localDateStr(), windows: w })); } catch (e) { /* ignore */ } };
const VAULT_SEEN_KEY = 'cn.vault.celebrated.v1'; const VAULT_BOUGHT_KEY = 'cn.vault.bought.v1'; const VAULT_SESSION_KEY = 'cn.vault.session.v1';
const dayLoad = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || '{}'); return v && v.day === localDateStr() ? v.list : null; } catch (e) { return null; } };
const daySave = (k, list) => { try { localStorage.setItem(k, JSON.stringify({ day: localDateStr(), list })); } catch (e) { /* ignore */ } };
const vaultBought = ref(dayLoad(VAULT_BOUGHT_KEY) || []);
// The vault bank is only this session's points. No saved Start baseline means 0:
// the day's earlier total must not open an app before this session has earned it.
const dayVaultPoints = computed(() => (sessionEarnedPts.value == null ? 0 : sessionEarnedPts.value));
const vaultReport = ref(null);
try { vaultReport.value = readSnapshot(localStorage); } catch (e) { /* private mode: hydrate fills it */ }
const vaultReportText = computed(() => formatOwnerReport(vaultReport.value));
const mirrorVaultReport = (report) => { if (report && report.rows && report.rows.length) clingLock.saveVaultReport(report).catch(() => {}); return report; };
const keepVaultReport = (report) => { vaultReport.value = report; return mirrorVaultReport(report); };
const reloadSentReport = () => {
  const adoptedAt = new Date().toISOString();
  try { keepVaultReport(replaceSnapshot(localStorage, SENT_REPORT_ROWS, adoptedAt)); }
  catch (e) { keepVaultReport(sentReport(adoptedAt)); }
};
const nameVaultApps = async () => {
  try {
    const r = await clingLock.pickNamedApps({ selection: true });
    if (r && r.saved) syncVault();
  } catch (e) { showNoteToast((e && e.message) || 'Could not update locked apps.', { error: true }); }
};
const saveVaultReportText = (text) => {
  const parsed = parseOwnerReport(text);
  if (!parsed.ok) { showNoteToast(parsed.error, { error: true }); return; }
  const adoptedAt = new Date().toISOString();
  let next;
  try { next = applyOwnerReport(localStorage, parsed, adoptedAt); }
  catch (e) { next = reportFromRecord({ ...parsed, adoptedAt }); }
  keepVaultReport(next);
  showNoteToast(parsed.error || 'Report saved on this device.');
};
const hydrateVaultReport = async () => {
  let local = null;
  try { local = readSnapshot(localStorage); } catch (e) { local = null; }
  const native = await clingLock.readVaultReport();
  const nativeReport = native && Array.isArray(native.rows) && native.rows.length ? reportFromRecord(native) : null;
  if (nativeReport && nativeReport.rows.length && (!local || (Date.parse(nativeReport.adoptedAt) || 0) > (Date.parse(local.adoptedAt) || 0))) {
    try { local = writeSnapshot(localStorage, nativeReport); } catch (e) { local = nativeReport; }
  }
  if (!local || !local.rows.length) {
    const adoptedAt = new Date().toISOString();
    try { local = adoptSentReport(localStorage, adoptedAt); } catch (e) { local = sentReport(adoptedAt); }
  }
  if (local && local.rows.length && (!nativeReport || (Date.parse(local.adoptedAt) || 0) >= (Date.parse(nativeReport.adoptedAt) || 0))) mirrorVaultReport(local);
  vaultReport.value = local;
};
const sessionPriceCap = computed(() => { const frozen = displayedSessionGoal(eh.lock.value, 0); if (frozen > 0) return frozen; const t = sessionGate.value && Number(sessionGate.value.target); return t > 0 ? t : 0; });
hydrateVaultReport();
const gpVault = computed(() => { if (!lockAvailable() || !isViewingToday.value) return null;
  return vaultView({ apps: vaultData.value.apps || [], days: vaultData.value.days || {}, todayYmd: localDateStr(), points: dayVaultPoints.value, priceCap: sessionPriceCap.value,
    report: vaultReport.value, debt: false, windows: vaultWindows.value, nowMs: vaultNow.value, wait: eh.wait && eh.wait.value, bought: vaultBought.value, accessOpen: true }); });
const vaultSessionId = () => { const l = eh.lock.value; if (!eh.running.value || !l || !l.startMs) return ''; return `${l.dayKey || ''}#${Number(l.index) || 0}:${l.startMs}`; };
const loadVaultSession = () => { try { return localStorage.getItem(VAULT_SESSION_KEY) || ''; } catch (e) { return ''; } };
const saveVaultSession = (k) => { try { localStorage.setItem(VAULT_SESSION_KEY, k || ''); } catch (e) { /* ignore */ } };
// New lock-in / next session: forget today's earlier buys and revoke the native allowance (endVaultApps → VaultAllow.clearActive + re-shield).
// Same session keeps the buys. Runs on the vault queue so a sync cannot re-allow the old set afterwards.
const relockVaultForSession = () => runVault(async () => {
  const next = vaultSessionReset({ sessionKey: vaultSessionId(), storedKey: loadVaultSession(), bought: vaultBought.value || [] });
  if (!next.reset) return;
  vaultBought.value = next.bought; daySave(VAULT_BOUGHT_KEY, next.bought); saveVaultSession(next.sessionKey);
  if (lockAvailable()) await clingLock.endVaultApps();
  vaultSave(stopWindows(vaultWindows.value, Date.now())); vaultNow.value = Date.now();
});
let vaultJob = Promise.resolve(); let syncQueued = false;
const runVault = (fn) => { const run = vaultJob.then(() => fn()); vaultJob = run.then(() => {}, () => {}); return run; };
const syncVault = () => { if (syncQueued) return vaultJob; syncQueued = true; return runVault(async () => { syncQueued = false;
  if (!lockAvailable()) return;
  vaultNow.value = Date.now(); if (vaultWindows.value.length && !vaultLoad().length) vaultWindows.value = []; // new day
  const savedBought = dayLoad(VAULT_BOUGHT_KEY); if (savedBought) vaultBought.value = savedBought; else if ((vaultBought.value || []).length) vaultBought.value = [];
  const u = await clingLock.vaultUsage(); if (u && !u.error) {
    let named = [];
    try { const lab = await clingLock.labeledApps(); named = (lab && lab.apps) || []; } catch (e) { named = []; }
    vaultData.value = { days: u.days || {}, apps: prepareVaultApps(localStorage, u.apps || [], named) };
  }
  clingLock.startUsage().catch(() => {}); // after the catalog sync inside vaultUsage, so Screen Time pings cover the chosen apps
  const stv = await clingLock.vaultState();
  const v = gpVault.value; const live = stv && stv.live;
  // A priced app stays released after this session. The next session Begin is what takes the hole back (vaultSessionReset).
  const plan = vaultTimerPlan({ accessOpen: true, view: v, nativeLive: !!live, nativeIds: (stv && stv.ids) || [], nowMs: Date.now(), liveUntil: live ? Number(stv.untilMs) || 0 : 0, accessUntil: releaseUntilMs(Date.now(), !!(v && v.goalMet)) });
  if (plan.action === 'close') {
    await clingLock.endVaultApps(); vaultSave(stopWindows(vaultWindows.value, Date.now())); vaultNow.value = Date.now();
  } else if (!live && v && v.live) vaultSave(stopWindows(vaultWindows.value, Date.now()));
  else if (plan.action === 'allow') {
    const r = await clingLock.allowVaultApps(plan.ids, plan.untilMs);
    if (r && r.allowed > 0 && !live) vaultSave([...vaultWindows.value, { startMs: Date.now(), endMs: plan.untilMs }]);
    vaultNow.value = Date.now();
  }
  armVaultUnlock();
}); };
// The first sync only records apps already open, so a refresh does not replay the release.
// Later, one popup covers every app that newly crosses its price together.
let vaultUnlockArmed = false;
const armVaultUnlock = () => {
  if (vaultUnlockArmed) return;
  vaultUnlockArmed = true;
  const openIds = (gpVault.value && gpVault.value.items || []).filter((a) => a.open).map((a) => a.id);
  daySave(VAULT_SEEN_KEY, [...new Set([...(dayLoad(VAULT_SEEN_KEY) || []), ...openIds])]);
};
watch(() => (gpVault.value ? gpVault.value.items.filter((a) => a.open).map((a) => a.id).join(',') : ''), (next, prev) => {
  if (!vaultUnlockArmed) return;
  const items = (gpVault.value && gpVault.value.items) || [];
  const fresh = freshUnlocks(String(prev || '').split(',').filter(Boolean), items, dayLoad(VAULT_SEEN_KEY) || []);
  if (!fresh.length) return;
  daySave(VAULT_SEEN_KEY, [...new Set([...(dayLoad(VAULT_SEEN_KEY) || []), ...fresh.map((a) => a.id)])]);
  const c = unlockCelebration(fresh); if (c) celebrate({ ...c, robot: robotPng });
  if (fresh.some((a) => a.boss)) offerAppReview('boss_unlock');
});
const vaultStart = async () => { const v = gpVault.value; const now = Date.now(); const plan = startPlan(v, now); if (!plan) return;
  const r = await clingLock.allowVaultApps(plan.ids, plan.untilMs);
  if (!r || !(r.allowed > 0)) { error.value = r && r.reason === 'debt' ? 'Vault closed: a missed goal keeps apps locked.' : "Couldn't open the vault apps right now."; return; }
  vaultSave([...vaultWindows.value, { startMs: plan.startMs, endMs: plan.untilMs }]); vaultNow.value = now; };
const vaultStop = async () => { await clingLock.endVaultApps(); vaultSave(stopWindows(vaultWindows.value, Date.now())); vaultNow.value = Date.now(); };

// B44 wake-up auto-lock: keep iOS's daily wake schedule in step with the setting, wake time, day length, evening blocks and skip.
let wakeSig = '';
const syncWakeLock = async (st) => {
  const pi = eh.phaseInfo.value; const plan = eh.plan.value || {};
  const r = wakeLockPlan({ enabled: effWakeAuto.value, lockInEnabled: lockIn.value.enabled, native: true, authorized: st.authorization === 'approved', selectionCount: st.selectionCount || 0,
    wakeTime: plan.wakeTime, hours: eh.hoursPref.value, wakeMs: pi.wakeMs, blocks: eh.pendingBlocks.value });
  const skip = lockIn.value.skipDate && lockIn.value.skipDate === (pi.dayKey || '') ? localDateStr() : '';
  const sig = JSON.stringify([r.action, r.hour, r.minute, r.minutes, skip]); if (sig === wakeSig) return; wakeSig = sig;
  if (r.action === 'schedule') { const x = await clingLock.scheduleWakeLock(r); if (!x || x.monitor !== 'ok') { wakeSig = ''; console.warn('[clingLock] scheduleWakeLock', x && x.monitor); } }
  else await clingLock.cancelWakeLock();
  await clingLock.setWakeSkip(skip);
};
// Evening mode: hand every pending lock-in block to iOS (DeviceActivity) so the shield goes up at its start even when ClingNote is closed.
// Same opt-in as the day lock (lock pref + picked apps). Each block is scheduled once per key; native ignores blocks < 15 min long.
const nativeScheduled = new Set();
const scheduleLaterLocks = async (st) => {
  if (!lockEnabled() || !(st.selectionCount > 0)) return;
  for (const b of eh.pendingBlocks.value) {
    const key = `${b.dayKey}_${b.index}`; if (nativeScheduled.has(key) || b.startMs <= Date.now()) continue;
    nativeScheduled.add(key);
    const r = await clingLock.scheduleLock({ startMs: b.startMs, untilMs: b.endMs, key });
    if (!r || r.monitor !== 'ok') { nativeScheduled.delete(key); console.warn('[clingLock] scheduleLock', r && r.monitor); }
  }
};
watch(() => [eh.running.value, eh.phase.value, eh.pendingBlocks.value.length, pointsAccumulated.value, dayVaultPoints.value, dayRequiredPts.value, streakProgress.value, lockUnlockedDay.value, bossMode.value, strictGoal.value, (selectedDayRoutine.value || []).map((t) => t && `${t.timerActive ? 1 : 0}:${t.timerPausedAt || ''}:${t.timerEndTime || ''}`).join(','), Math.floor(nowTick.value / 60000)], () => { syncAppLock(); });
// A new session lock (e.g. session 2 started from the shutdown card) or a settled shutdown: re-sync once its doc has landed.
watch(() => { const l = eh.lock.value || {}; const sh = eh.shutdown && eh.shutdown.value; return `${l.index}:${l.startMs}:${l.endMs}:${isLoading.value}:${(todayTasksForTarget.value || []).length}:${sh ? sh.opensAtMs || 1 : 0}`; }, () => { captureSessionGate(); syncAppLock(); });
onMounted(() => { setTimeout(syncAppLock, 1200); });
// Shutdown-screen Give up writes the release and fires this so shields drop even if Chrome called persist itself.
const onSessionReleased = () => { syncAppLock(); };
onMounted(() => window.addEventListener('cn:session-released', onSessionReleased));
onBeforeUnmount(() => window.removeEventListener('cn:session-released', onSessionReleased));
watch(() => { const d = eh.appLockDebt.value; return d ? d.sessionKey : ''; }, () => { syncAppLock(); }); // missed-goal lock set / paid (server or cache)
// Emergency unlock (assistant tool + sergeant menu): stops the shield for today and books the point penalty.
const emergencyUnlock = async () => { if (!emergencyOn.value) return { summary: 'Emergency unlock is turned off in Settings.', penalty: 0, refused: true }; await clingLock.stopLock(); hardLocked.value = false; const day = localDateStr(); let pen = []; try { pen = JSON.parse(localStorage.getItem(PENALTY_KEY) || '[]'); } catch (e) { /* ignore */ }
  const at = Date.now(); pen.push({ day, points: EMERGENCY_PENALTY, at, uid: userId.value || '' }); try { localStorage.setItem(PENALTY_KEY, JSON.stringify(pen.slice(-60))); } catch (e) { /* ignore */ }
  if (userId.value) { try { await setDoc(doc(db, 'streaks', userId.value), { lockPenalties: arrayUnion({ day, points: EMERGENCY_PENALTY, at }) }, { merge: true }); } catch (e) { console.warn('penalty sync', e && e.message); } }
  lockUnlockedDay.value = day; return { summary: `Unlocked. Penalty: ${EMERGENCY_PENALTY} extra points owed today.`, penalty: EMERGENCY_PENALTY }; };
// ---- Coach game plan (strict mode): fixed week, focus block, breaks, hard close, size points, locking, close picker ----
// Plan lives in users/{uid}.gamePlan; the per-day log in users/{uid}.gpLog['YYYY-MM-DD'] = { earned, goal, penalty }.
const gpPenaltyNote = computed(() => { const p = gpPenalty.value; if (!p || !p.points) return ''; const ago = (Date.now() - (Number(p.at) || 0)) / 864e5; if (ago > 2) return '';
  return `−${p.points} pts on ${p.day === gpPhase.value.dayKey ? 'today' : p.day}: Screen Time access for ClingNote was turned off. Turn it back on in Settings → Screen Time.`; });
const gpQuiet = computed(() => gpOn.value && gpPhase.value.phase === 'focus'); // in-app quiet: the boss panel and nudges wait for the break
const gpGate = computed(() => gpOn.value && routineItems.value.length > 0 && !GP.checklistDone(routineItems.value) && gpPhase.value.phase !== 'closed');
const gpText = computed(() => (gpGate.value && !['focus', 'break', 'late'].includes(gpPhase.value.phase) ? '🔒 Checklist first · ' : '') + GP.rowText(gpPhase.value, { earned: sessionEarnedPts.value == null ? gpEarned.value.points : sessionEarnedPts.value, goal: sessionTargetPts.value == null ? strictGoal.value : sessionTargetPts.value, label: sessionEarnedPts.value == null && gpSession.value ? SP.sessionLabel(gpSession.value, gp.value.sessions) : '' })
);
// Break unlocked alert: once per break number per day ("Break 1 unlocked: 15 min"). Optional: nothing unlocks until the user
// taps the 🎁 / Take break (Home line, or the notification's Take break action on iOS).
const GP_TIER_KEY = 'cn.gp.tierAlert';
watch(() => gpOn.value && gpLoaded.value && isViewingToday.value && `${gpBreakStatus.value.n}:${gpBreakStatus.value.ok}:${gpEarned.value.points}`, (key) => {
  if (key === false) return; const k = gpPhase.value.dayKey; if (gpPhase.value.phase === 'closed') return;
  const st = gpBreakStatus.value; let stored = null; try { stored = JSON.parse(localStorage.getItem(GP_TIER_KEY) || 'null'); } catch (e) { /* ignore */ }
  const n = alertTier(stored, k, GP.breakToAlert(st)); if (!n) return;
  try { localStorage.setItem(GP_TIER_KEY, JSON.stringify({ day: k, n })); } catch (e) { /* ignore */ }
  const note = GP.breakAlertText(st); const pts = gpEarned.value.points;
  if (lockAvailable()) clingLock.offerBreak({ v: GP.BREAK_RULES_VERSION, n: st.n, minutes: gpBank.value || st.min, points: pts, title: note.title, body: note.body, day: k, closeMs: gpPhase.value.closeMs });
  else scheduleLocal(`gp:tier:${k}:${n}`, { title: note.title, body: note.body, at: new Date(Date.now() + 1000), route: '/home', type: 'gp' });
});
// Not (or no longer) earned: withdraw any posted Take break offer so the lock-screen action cannot start a break.
watch(() => gpProgKnown.value && !gpBreakStatus.value.ok, (v) => { if (v && lockAvailable()) clingLock.clearBreakOffer(); }, { immediate: true });
// A running break that stops being earned (or was never earned: stale, legacy, pre-login, closed-app action) ends now.
watch(() => gpProgKnown.value && GP.breakActive(gpBreak.value, nowTick.value) && !gpBreakOk(gpBreak.value, nowTick.value), (v) => { if (v) syncAppLock(); });
// Ready span (never truncated): "15m break ready" or what is missing ("3 tasks to 15m break"); the points are in the main text.
const gpReady = computed(() => { const ph = gpPhase.value.phase; if (ph === 'closed' || ph === 'break') return '';
  return `· ${gpBreakStatus.value.text}`; }); // always visible, own span (never ellipsized)
const gpReview = computed(() => (gpOn.value && gpLoaded.value && GP.reviewDue(gp.value, nowTick.value) ? GP.weekSummary(gpLog.value, gp.value, nowTick.value) : null));
// Day log for history/weekly review (one merge write when the numbers change).
let gpLogSig = '';
watch(() => [gpOn.value, gpLoaded.value, isViewingToday.value, gpEarned.value.points, strictGoal.value, gpPenaltyToday.value], () => {
  if (!gpOn.value || !gpLoaded.value || !isViewingToday.value || !userId.value) return;
  const k = gpPhase.value.dayKey; const e = { earned: gpEarned.value.points, goal: strictGoal.value, ...(gpPenaltyToday.value ? { penalty: gpPenaltyToday.value } : {}) };
  const sig = JSON.stringify([k, e]); if (sig === gpLogSig) return; gpLogSig = sig;
  gpLog.value = { ...gpLog.value, [k]: e };
  updateDoc(doc(db, 'users', userId.value), { [`gpLog.${k}`]: e }).catch(() => saveBossField({ gpLog: { [k]: e } }));
});
// Device notifications: break earned (at each focus end), hard close + day recap, weekly review. Focus sessions hold other local notifications (quiet windows).
let gpNoteSig = '';
watch(() => [gpOn.value, gpPhase.value.startMs, gp.value.reviewDow, gp.value.reviewTime, strictGoal.value, Math.floor(gpEarned.value.points / 10)], () => {
  if (!gpOn.value) return;
  const w = gpPhase.value; GP.setQuietWindows(GP.quietWindows(gp.value, w.startMs));
  const sig = JSON.stringify([w.startMs, strictGoal.value, gpEarned.value.points, gp.value.reviewDow, gp.value.reviewTime, gp.value.sessions, gpBreakLog.value.length, eh.lock.value && eh.lock.value.endMs, eh.session.value && eh.session.value.of]); if (sig === gpNoteSig) return; gpNoteSig = sig;
  const now = Date.now(); const k = w.dayKey;
  for (const s of GP.segments(gp.value, w.startMs)) if (s.endMs > now) { const n = GP.breakNote(s.n, gp.value.sessions, gp.value.breakMin); scheduleLocal(`gp:break:${k}:${s.n}`, { ...n, at: new Date(s.endMs), route: '/home', type: 'gp' }); }
  cancelLocal(`gp:pace:${k}`); // midday pacing note removed (focus sessions are morning + afternoon only)
  // Day-end recap: the existing close note now carries the recap; it fires at the hard close or when the last chosen session ends.
  const ss = eh.session.value; const lk = eh.lock.value; const lastEnd = ss && lk && lk.dayKey === k && ss.of && (lk.index || 0) + 1 >= ss.of ? lk.endMs : 0;
  const at = recapAt({ closeMs: w.closeMs, lastSessionEndMs: lastEnd }); const bk = GP.breaksOn(gpBreakLog.value, k);
  const done = ss && lk && lk.dayKey === k ? (lk.index || 0) + 1 : GP.segments(gp.value, w.startMs).length;
  if (at > now) scheduleLocal(`gp:close:${k}`, { title: 'Day done', body: `${GP.recapText({ points: gpEarned.value.points, sessionsDone: done, sessions: gp.value.sessions, breaks: bk.count, breakMin: bk.min })}. Unfinished tasks stay on your list for the next session.`, at: new Date(at), route: '/home', type: 'gp' });
  const nextReview = GP.lastReviewAt(gp.value, now) + 7 * 864e5;
  scheduleLocal(`gp:review:${GP.reviewKey(gp.value, nextReview)}`, { title: 'Weekly review', body: 'See your week and set next week’s plan.', at: new Date(nextReview), route: '/home', type: 'gp' });
});
const gpApplyReview = (acceptedIds = []) => {
  const s = gpReview.value; let acc = {}; for (const p of (s && s.proposals) || []) if (acceptedIds.includes(p.id) && p.id !== 'queued') acc = { ...acc, ...p.patch };
  if (!acceptedIds.includes('queued')) gp.value = { ...gp.value, pending: null };
  gp.value = GP.applyReview(gp.value, Date.now(), acc); gpSave(); showRepeatToast('Next week is set. Same plan every day until the next review.');
};
// 6. Screen Time revoked (approved before, not now): -25 pts on today, shown in the row, the morning report and the weekly review.
const GP_AUTH_KEY = 'cn.gp.auth';
const gpAuthCheck = (st) => {
  if (!gpOn.value || !st || !st.authorization) return;
  let prev = ''; try { prev = localStorage.getItem(GP_AUTH_KEY) || ''; } catch (e) { /* ignore */ }
  if (st.everApproved) prev = 'approved';
  const day = gpPhase.value.dayKey; const r = GP.authCheck({ prev, now: st.authorization, day, bookedDay: gpPenalty.value && gpPenalty.value.day });
  try { localStorage.setItem(GP_AUTH_KEY, st.authorization === 'approved' ? 'approved' : (r.revoked ? 'revoked' : prev)); } catch (e) { /* ignore */ }
  if (r.penalty) { gpPenalty.value = { day, points: r.penalty, reason: 'screen-time-revoked', at: Date.now() }; saveBossField({ gpPenalty: gpPenalty.value }); }
};
// 6. Optional (Settings → Coach mode toggle, default off) early unlock with a friend's OK: share a link; the friend approves on the website; then an 8 s countdown before the shield drops.
const GP_UNLOCK_KEY = 'cn.gp.unlock';
const gpUnlock = ref((() => { try { const v = JSON.parse(localStorage.getItem(GP_UNLOCK_KEY) || 'null'); return v && v.day === localDateStr() ? v : { status: '' }; } catch (e) { return { status: '' }; } })());
const gpUnlockSet = (v) => { gpUnlock.value = { day: localDateStr(), ...v }; try { localStorage.setItem(GP_UNLOCK_KEY, JSON.stringify(gpUnlock.value)); } catch (e) { /* ignore */ } };
const gpCall = async (body) => { const u = auth.currentUser; if (!u) throw new Error('Sign in first');
  const r = await fetch(fnUrl('friend-unlock'), { method: 'POST', headers: { Authorization: `Bearer ${await u.getIdToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Request failed'); return j; };
const gpShare = async () => { const url = gpUnlock.value.url; if (!url) return;
  const text = `Can you OK ${gpUnlock.value.minutes} min of my apps early? ${url}`;
  try { if (navigator.share) { await navigator.share({ title: 'ClingNote unlock', text, url }); return; } } catch (e) { /* cancelled */ }
  try { await navigator.clipboard.writeText(url); showRepeatToast('Link copied. Send it to your friend.'); } catch (e) { /* ignore */ } };
const gpAsk = async (minutes) => { if (!gp.value.friendUnlock) return;
  try { const j = await gpCall({ action: 'request', friendName: gp.value.friend && gp.value.friend.name, minutes });
    gpUnlockSet({ status: 'pending', token: j.token, url: j.url, minutes }); gpShare(); }
  catch (e) { gpUnlockSet({ status: 'error', error: e.message }); }
};
let gpPollBusy = false;
watch(() => Math.floor(nowTick.value / 5000), async () => {
  const u = gpUnlock.value;
  if (u.status === 'pending' && u.token && !gpPollBusy) { gpPollBusy = true;
    try { const j = await gpCall({ action: 'status', token: u.token });
      if (j.status === 'approved') gpUnlockSet({ ...u, status: 'counting', startMs: Date.now(), left: GP.FRICTION_SEC });
      else if (j.status !== 'pending') gpUnlockSet({ ...u, status: j.status }); } catch (e) { /* retry next tick */ } finally { gpPollBusy = false; } }
});
watch(nowTick, async () => {
  const u = gpUnlock.value; if (u.status !== 'counting') return;
  const left = GP.countdown(u.startMs, Date.now()); if (left !== u.left) gpUnlock.value = { ...u, left };
  if (left === 0) { gpUnlockSet({ ...u, status: 'open', left: 0, untilMs: Date.now() + u.minutes * 60000 }); if (lockAvailable()) { lockOn = null; await clingLock.stopLock(); } hardLocked.value = false; syncAppLock(); }
});
// Hard lock chosen at day start: pick apps once if needed, turn the lock on, the shield runs until the day ends (shouldShield/endMs).
const keepSessionGoing = () => { const key = sessionGateKey.value; if (!key) return; endChoice.value = 'keep'; writeEndChoice(key, 'keep'); };
// End session (the goal-reached prompt) and Give up (on the countdown card) both end the session early on the server, the same
// record either way, then open the locked apps right away: release written for this session, shields dropped, synced.
const endSessionManual = async ({ reason = 'end' } = {}) => {
  const key = sessionId(eh.lock.value) || sessionGateKey.value;
  const relKey = releaseKeyOf(eh.lock.value);
  if (key) { endChoice.value = 'end'; writeEndChoice(key, 'end'); }
  try { await eh.endSession(); }
  catch (e) { showNoteToast((e && e.message) || 'Could not end the session.', { error: true }); return false; }
  if (relKey) writeRelease(localStorage, { key: relKey, day: localDateStr(), reason });
  try { await persistEndRelease(); await syncAppLock(); } catch (e) { console.warn('[clingLock] end release', e && e.message); }
  return true;
};
// Give up: one confirm, then exactly End session (same server end, same scoring, same unlock).
const giveUpSession = async () => {
  if (!eh.running.value) return false;
  if (!window.confirm('Give up this session? It ends now and your apps open.')) return false;
  return endSessionManual({ reason: 'give-up' });
};
// The timer ending does not start a session. Start next session on the shutdown screen is the tap, and the server still enforces the 2-hour wait.
const maybeAutoNext = () => false;
let nextFlight = false;
const applyDayRollover = async () => {
  if (nextFlight || ehStarting || !eh.st.loaded) return;
  const l0 = eh.lock.value;
  const today0 = localDateStr();
  if (eh.running.value && l0 && l0.dayKey === today0) return;
  nextFlight = true;
  try {
    await clingLock.clearGoalRelease();
    const l = eh.lock.value;
    const today = today0;
    if (eh.running.value && l && l.dayKey && l.dayKey !== today) {
      try { await eh.endSession(); } catch (e) { console.warn('day rollover end', e && e.message); }
    }
    try { await fetchSelectedDayRoutine(); } catch (e) { /* the next start fetches again */ }
    // A new calendar day asks for Start. It does not confirm the hours or lock apps on its own.
  } finally { nextFlight = false; }
};
const DAY_SEEN_KEY = 'cn.session.daySeen.v1';
let dayIv = null;
const checkDayRollover = () => {
  if (!eh.st.loaded) return;
  const d = localDateStr();
  let prev = '';
  try { prev = localStorage.getItem(DAY_SEEN_KEY) || ''; } catch (e) { prev = ''; }
  const lockDay = (eh.lock.value && eh.lock.value.dayKey) || '';
  const crossed = (prev && prev !== d) || (!prev && lockDay && lockDay < d);
  try { localStorage.setItem(DAY_SEEN_KEY, d); } catch (e) { /* ignore */ }
  if (crossed) applyDayRollover();
};
watch(() => [eh.running.value, eh.lock.value && eh.lock.value.endMs, eh.session.value && eh.session.value.canStart, eh.wait.value && eh.wait.value.untilMs], () => { maybeAutoNext(); });
watch(() => eh.st.loaded, (ok) => { if (ok) checkDayRollover(); });
onMounted(() => { dayIv = setInterval(checkDayRollover, 20000); checkDayRollover(); });
onBeforeUnmount(() => clearInterval(dayIv));
const startHardLock = async (o = {}) => {
  try {
    if (!lockAvailable()) return;
    const a0 = await clingLock.requestAuthorization(); if (a0.status !== 'approved') { showNoteToast('Screen Time permission was not given, so apps stay unlocked.', { error: true }); return; }
    const st = await clingLock.status(); if (!(st.selectionCount > 0)) { const r = await clingLock.pickApps(); if (!r.saved) return; }
    try { localStorage.setItem(LOCK_PREF, '1'); } catch (e) { /* ignore */ }
    if (o.sessionBegin) await relockVaultForSession(); // before the shield: forget earlier buys and revoke their allowance
    if (o.sessionBegin && eh.lock.value && eh.lock.value.endMs > Date.now() + 60000) { const r = await clingLock.startLock(eh.lock.value.endMs, 'ClingNote lock-in', { sessionBegin: true }); if (r && r.monitor === 'ok') lockOn = eh.lock.value.endMs; }
    await syncAppLock(); if (hardLocked.value) setTimeout(() => coachStart('lock-on'), 1500);
  } catch (e) { showNoteToast((e && e.message) || 'Could not update locked apps.', { error: true }); }
};
// ---- Siri / Shortcuts / Action Button "Add task" queue ----
// Native takeIntents() clears the App Group queue, so items are copied into a local buffer first and only removed once saved
// (or dropped for good, e.g. daily limit). Nothing runs until the user and today's list are loaded; tasks always land on today.
// Pull + save run through the central single-flight drain (src/native/intentDrain.js); this is only the saver.
const saveBufferedIntents = async () => {
  {
    const buf = readIntentBuffer(localStorage);
    if (!buf.length || !userId.value || todayIdx.value < 0 || !days[todayIdx.value]) return; // retried on the next mount / foreground / login
    if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
    const keep = []; const added = []; const dropped = [];
    for (const it of buf) {
      let outcome = 'retry';
      try { const snap = await assistantExecutor.snapshot(); const v = validateCall('create_tasks', intentCreateArgs(it, snap.today), snap);
        const res = v.ok ? await assistantExecutor.run('create_tasks', v.args) : null; outcome = intentOutcome({ validated: v, result: res });
        if (outcome === 'drop') dropped.push(`${it.title}: ${(v.ok ? res?.failed?.[0]?.error : v.error) || 'not saved'}`);
      } catch (e) { console.error('siri add', e.message); outcome = intentOutcome({ error: e }); }
      if (outcome === 'done') added.push(it.title);
      else if (outcome === 'retry') { const n = bumpIntentTries(it); if (intentOutOfTries(n)) dropped.push(`${it.title}: could not save`); else keep.push(n); }
    }
    writeIntentBuffer(localStorage, keep);
    if (dropped.length) showNoteToast(`Siri task not added: ${dropped[0]}`, { error: true });
    else if (added.length) showNoteToast(added.length === 1 ? `Added from Siri: “${added[0]}”` : `Added ${added.length} tasks from Siri`);
  }
};
const drainIntents = () => (nativeAvailable() ? runIntentDrain({ take: clingNative.takeIntents, store: localStorage }, 'home') : null);
const unregIntents = registerIntentHandler(saveBufferedIntents);
// today's list finishing loading is a trigger too (cold launch straight from Siri)
watch(() => !!(userId.value && todayIdx.value >= 0 && days[todayIdx.value]), (ready) => { if (ready) setTimeout(drainIntents, 800); });
watch(userId, (u) => { if (u) setTimeout(drainIntents, 1500); });
const onIntentVisible = () => { if (!document.hidden) { drainIntents(); syncAppLock(); } };
onMounted(() => { setTimeout(drainIntents, 1500); document.addEventListener('visibilitychange', onIntentVisible); });
onBeforeUnmount(() => { document.removeEventListener('visibilitychange', onIntentVisible); unregIntents(); });
// ---- Siri "Start a timer in ClingNote" (ClingIntents.StartTimerIntent queues {taskId, minutes, ts}; latest fresh request wins) ----
let timerDraining = false;
const drainTimerIntents = async () => {
  if (!nativeAvailable() || timerDraining || !userId.value || todayIdx.value < 0) return; timerDraining = true;
  try {
    const r = await clingNative.takeTimerIntents(); if (!(r.items || []).length) return;
    if (!isViewingToday.value) { selectedDayIndex.value = todayIdx.value; await fetchSelectedDayRoutine(); }
    const pick = pickTimerIntent(r.items, selectedDayRoutine.value);
    if (!pick) return;
    if (pick.error) { showNoteToast(`Siri timer: ${pick.error}`, { error: true }); return; }
    selectedTimerTaskIndex.value = pick.index; selectedTimerHours.value = Math.floor(pick.minutes / 60); selectedTimerMinutes.value = pick.minutes % 60;
    if ((await startTimer()) !== false) showNoteToast(`Timer started: ${pick.minutes} min for “${pick.title}”`);
  } catch (e) { console.warn('siri timer', e && e.message); } finally { timerDraining = false; }
};
const onTimerIntentVisible = () => { if (!document.hidden) setTimeout(drainTimerIntents, 800); };
watch(userId, (u) => { if (u) setTimeout(drainTimerIntents, 2000); });
onMounted(() => { setTimeout(drainTimerIntents, 2000); document.addEventListener('visibilitychange', onTimerIntentVisible); });
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onTimerIntentVisible));
watch(() => [discState.value.bossDate, discState.value.bossClearedDate, !!disciplineSettings.value.enabled, disciplineSettings.value.deadline], () => scheduleRecheck('gate'));
watch(() => [daySession.value.started, String(daySession.value.startTime && (daySession.value.startTime.seconds || daySession.value.startTime))], () => scheduleRecheck('day-start'));
watch(() => (isViewingToday.value ? (selectedDayRoutine.value || []).map((t) => `${t && taskKey(t)}:${t && t.completed ? 1 : 0}:${t && t.status}:${t && t.completedAt}`).join('|') : ''), () => scheduleRecheck('tasks'));
watch(todayStr, () => scheduleRecheck('new-day'));
let streakTick = null; const onRecheckVisible = () => { if (document.visibilityState === 'visible') scheduleRecheck('visible'); };
const onRecheckResume = () => scheduleRecheck('resume');
onMounted(() => {
  streakTick = setInterval(() => { if (document.visibilityState !== 'hidden') recheckStreak('timer'); }, STREAK_RECHECK_MS);
  document.addEventListener('visibilitychange', onRecheckVisible); window.addEventListener('focus', onRecheckResume); window.addEventListener('cn:app-resume', onRecheckResume);
  import('@capacitor/app').then(({ App }) => App.addListener('resume', onRecheckResume)).then((h) => { recheckResumeHandle = h; }).catch(() => {});
});
let recheckResumeHandle = null;
onBeforeUnmount(() => { clearInterval(streakTick); clearTimeout(recheckTimer); document.removeEventListener('visibilitychange', onRecheckVisible); window.removeEventListener('focus', onRecheckResume); window.removeEventListener('cn:app-resume', onRecheckResume); try { recheckResumeHandle && recheckResumeHandle.remove(); } catch (e) { /* */ } });
watch(dayRequiredPts, (n) => { if (isViewingToday.value && isNativeIOS()) import('@/utils/widgetSync').then((m) => m.setWidgetDayTarget(n)).catch(() => {}); }, { immediate: true });
const openAssistant = (listen = false) => {
  if (!gatePro(_proRouter, 'ask')) return;
  sfx('open');
  if (userId.value) loadAssistant(userId.value);
  if (!isViewingToday.value && todayIdx.value >= 0) selectedDayIndex.value = todayIdx.value; // the assistant works on today's list
  assistantListen.value = !!listen; askOpen.value = true;
};
// Assistant extras: read-only week snapshot (today = live list; other days one getDoc each, stale old-week completions shown as open).
const agentWeek = async (untilToday) => {
  const out = [];
  for (let i = 0; i < 7; i++) {
    if (untilToday && i > todayIdx.value) break;
    let tasks = [];
    if (i === todayIdx.value && isViewingToday.value) tasks = selectedDayRoutine.value;
    else { try { const snap = await getDoc(doc(db, 'weeklyRoutines', `${userId.value}_${days[i].day}`)); tasks = snap.exists() ? (snap.data().tasks || []) : []; } catch (e) { tasks = []; } }
    out.push({ day: days[i].day, tasks: pruneStaleDay(tasks || [], i).map((t) => (isStaleCompletion(t, i) ? { ...t, completed: false } : t)) });
  }
  return out;
};
const agentIdx = (task) => { const i = realIndex(task); if (i < 0) throw new Error('That task is no longer in today\'s list.'); return i; };
// Per-app lock by name (assistant lock_apps / unlock_apps / open_app_picker). Names resolve against labels the user confirmed in
// the native picker (utils/appLockNames). Unknown app -> guided LockGuideSheet, then the pending request resumes after picking.
const lockAppsCache = ref([]);
const lockGuide = ref({ open: false, step: 'guide', missing: [], firstTime: true, busy: false, error: '', summary: '', apps: [], pending: null });
const refreshLockApps = async () => { if (!lockAvailable()) return []; const r = await clingLock.labeledApps(); lockAppsCache.value = (r && r.apps) || []; return lockAppsCache.value; };
const runLockPlan = async (action, plan, pending) => {
  const until = action === 'lock' ? untilFor(pending) : 0;
  if (action === 'lock') {
    const a0 = await clingLock.requestAuthorization(); if (a0.status !== 'approved') return { error: 'Screen Time permission was not given.' };
    const r = await clingLock.lockApps(plan.labels, until); lockAppsCache.value = r.apps || lockAppsCache.value;
    return describeLock({ plan, r, until });
  }
  const before = lockAppsCache.value.slice(); const overall = await clingLock.status().catch(() => ({}));
  const r = plan.labels.length || plan.all ? await clingLock.unlockApps(plan.all ? ['*'] : plan.labels) : { unlocked: [] }; lockAppsCache.value = r.apps || lockAppsCache.value;
  const ta = taskAllow.value; const tt = ta && (selectedDayRoutine.value || []).find((x) => x && widgetTaskId(x) === ta.taskId);
  return describeUnlock({ plan, before, unlocked: r.unlocked || [], overall, all: !!plan.all, taskAllow: ta && tt ? { title: tt.title, count: ta.count, untilMs: ta.untilMs } : null });
};
const lockByName = async (name, a = {}) => {
  if (!lockAvailable()) return { error: 'App lock needs the ClingNote iPhone app (iOS 16+).' };
  const labels = (await refreshLockApps()).map((x) => x.label);
  // Guide owns the turn: close the assistant first (its sheet sat on top of the guide) and tell the loop to stop calling lock tools.
  const guideOpen = (summary) => ({ onboarding: true, done: true, summary, note: 'Guide is open; do not call lock tools again this turn.' });
  if (lockGuide.value.open) return guideOpen('The app list guide is already open.'); // repeat call: don't reset the guide
  if (name === 'open_app_picker') { askOpen.value = false; lockGuide.value = { ...lockGuide.value, open: true, step: 'guide', missing: [], firstTime: !labels.length, busy: false, error: '', pending: null }; return guideOpen('Opened the app list guide.'); }
  const action = name === 'lock_apps' ? 'lock' : 'unlock';
  const plan = planLock(action, a, labels);
  if (plan.kind === 'ask') return { ask: plan.question };
  if (plan.kind === 'unnamed') return runLockPlan('unlock', { labels: [], unknown: plan.unknown }, a);
  if (plan.kind === 'onboard') { askOpen.value = false; lockGuide.value = { ...lockGuide.value, open: true, step: 'guide', missing: plan.missing, firstTime: plan.firstTime, busy: false, error: '', pending: plan.pending };
    return { ...guideOpen(`${joinNames(plan.missing)} ${plan.missing.length > 1 ? 'need' : 'needs'} to be picked once. I opened a short guide; the lock finishes right after.`), not_picked: plan.missing }; }
  return runLockPlan(action, plan, { ...a, apps: plan.labels });
};
const LOCK_PICK_TIMEOUT_MS = 60000;
const lockGuidePick = async () => {
  const g = lockGuide.value; lockGuide.value = { ...g, busy: true, error: '' };
  try {
    const a0 = await withTimeout(clingLock.requestAuthorization(), LOCK_PICK_TIMEOUT_MS);
    if (a0.status !== 'approved') { lockGuide.value = { ...lockGuide.value, error: 'Screen Time permission is needed. Allow it when iOS asks.' }; return; }
    const r = await withTimeout(clingLock.pickNamedApps(g.missing || []), LOCK_PICK_TIMEOUT_MS);
    lockAppsCache.value = r.apps || lockAppsCache.value;
    if (!r.saved) return;
    const next = resumePending(g.pending, lockAppsCache.value.map((x) => x.label), { saved: true });
    let summary = `Saved ${lockAppsCache.value.length} app${lockAppsCache.value.length === 1 ? '' : 's'}. Say "lock" and a name anytime.`;
    if (next.kind === 'run') { const res = await runLockPlan(g.pending.action, next, g.pending); summary = res.error || `${res.summary}${res.not_picked ? ` ${joinNames(res.not_picked)} wasn't picked.` : ''}`; }
    else if (next.kind === 'drop' && next.reason === 'not_picked') summary = `${joinNames(next.stillMissing)} wasn't picked, so nothing was locked.`;
    else if (next.kind === 'ask') summary = next.question;
    lockGuide.value = { ...lockGuide.value, step: 'done', summary, apps: lockAppsCache.value, pending: null };
  } catch (e) {
    lockGuide.value = { ...lockGuide.value, error: e && e.code === 'timeout' ? "Apple's app list didn't open. Try again." : 'Something went wrong. Try again.' };
  } finally { lockGuide.value = { ...lockGuide.value, busy: false }; }
};
const lockGuideClose = () => { lockGuide.value = { ...lockGuide.value, open: false, pending: null }; }; // closable even while busy
const assistantExecutor = createAssistantExecutor({
  tasks: () => todayTasksForTarget.value,
  today: () => getTodayId(),
  pro: () => rcProActive(auth.currentUser?.uid) || !!(gateCache && gateCache.pro),
  limitRemaining: async () => {
    const g = gateCache && Date.now() - gateCache.at < 60000 ? gateCache : await fetchGateData();
    const r = checkDailyLimit(g.pro, getTodayId(), [...g.lists, g.extra, [...pendingAdds.values()]], scheduledList.value || []);
    if (g.pro || r.limit == null) return null; // Pro: the assistant must not invent a daily cap
    return Math.max(0, r.limit - (Number(r.count) || 0));
  },
  stats: () => ({ streak: streak.value, points: pointsAccumulated.value, hours: eh.hoursPref.value,
    target: displayedSessionGoal(eh.lock.value, sessionTargetOf(todayTasksForTarget.value, eh.hoursPref.value, eh.stats.value).target),
    lock: eh.lock.value ? { endsAt: eh.endsLabel.value || '', earned: eh.lock.value.earned || 0, target: displayedSessionGoal(eh.lock.value, 0) } : null,
    upcoming: scheduledList.value || [], lockApps: lockAvailable() ? lockAppsCache.value : null, settings: { sounds: !!soundEnabled.value, boss_voice: !voMuted.value, spoken_replies: !!assistantSession.speak.value }, route: '/home' }),
  addTask: async (it) => {
    error.value = '';
    if (it.type === 'reminder') { const r = await saveReminder({ title: it.title, remindAt: it.remindAt }, { schedule: scheduleLocal }); return { ok: r.ok, error: r.error }; }
    newTask.value = { ...blankTask(), title: it.title, startTime: it.start || '', estimateMin: it.durationMin || '', section: it.section || '', priority: it.priority || newTask.value.priority,
      aiPoints: it.points || 0, aiComplexity: it.complexity || 0,
      ...(it.type === 'schedule' ? { sched: { ...blankSchedule(it.date), on: true, date: it.date, time: it.start || '09:00', ...(it.repeat ? { repeat: it.repeat, days: it.days || [] } : {}) } }
        : deferTo(it.date) ? { sched: { ...blankSchedule(it.date), on: true, date: it.date, time: it.start || '' } } : {}) };
    capOverride.value = true; agentAdd.value = true;
    try {
      const ok = !!(await addNewTask()) && (it.type === 'schedule' || !!deferTo(it.date) || (await lastAddPersist));
      const lim = limitHit.value;
      if (ok && it.type !== 'schedule' && !deferTo(it.date)) { // same Undo chip the old mic gave (kept longer: the sheet may still be open)
        const saved = [...(selectedDayRoutine.value || [])].filter((x) => x.title === it.title).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))[0];
        const entry = { id: `${Date.now()}-${Math.random()}`, title: it.title, createdAt: saved?.createdAt, dayName: days[selectedDayIndex.value]?.day, undoUntil: Date.now() + ASSIST_UNDO_MS };
        voiceAdded.value = [...voiceAdded.value, entry];
        setTimeout(() => { voiceAdded.value = voiceAdded.value.map((e) => (e.id === entry.id ? { ...e, undoUntil: 0 } : e)); }, ASSIST_UNDO_MS);
      }
      return ok ? { ok: true } : { ok: false, error: lim ? `Daily limit reached (${lim.limit}/day).` : error.value || 'not saved', limit: !!lim };
    } finally { capOverride.value = false; agentAdd.value = false; newTask.value = blankTask(); }
  },
  editTask: (task, patch) => editTask(agentIdx(task), task, patch),
  reschedule: async (task, { date, time }) => {
    if (date) return scheduleExistingTask(agentIdx(task), task, { date, time });
    return editTask(agentIdx(task), task, { startTime: time });
  },
  weekStats: async () => ({ ...weekStats(await agentWeek(true), { streak: streak.value, bestStreak: bestStreak.value }), pointsToday: pointsAccumulated.value, pointsNeededToday: dayRequiredPts.value || 0, streakDoneToday: streakProgress.value, streakLeft: Math.max(0, DAILY_STREAK_MIN - streakProgress.value), habits: habitSummary(loadHabits(userId.value), localDateStr()) }),
  findTasks: async ({ query, day }) => searchTasks(await agentWeek(false), scheduledList.value || [], { query, day }),
  suggestNext: async (a = {}) => (a.mode === 'roll' ? rollNext(selectedDayRoutine.value, rollCtx()) : suggestNext(selectedDayRoutine.value, { minutesLeft: eh.running.value ? Math.round(eh.remainingMs.value / 60000) : null })),
  snooze: async (task, minutes) => { const t = snoozeTo(new Date(), minutes); if (t.nextDay) return { error: 'That runs past midnight: reschedule it to tomorrow instead.' }; if ((await editTask(agentIdx(task), task, { startTime: t.time })) === false) return { error: 'Could not move it (day locked or offline).' }; return t; },
  addSubtasks: (task, items) => editTask(agentIdx(task), task, { subtasks: items.reduce((l, x) => addSubtask(l, x), subtasksOf(task)) }),
  rollUnfinished: async () => { if (!isViewingToday.value) return { moved: 0 }; const to = tomorrowStr(); let moved = 0;
    for (const t of rollCandidates(selectedDayRoutine.value)) { const i = agentIdx(t); if (i < 0) continue; await scheduleExistingTask(i, t, { date: to, time: t.startTime || '' }); moved++; }
    return { moved }; },
  autoSchedule: (o) => autoScheduleToday(o), // shared with the sergeant Replan
  habit: async (name, a) => { const uid = userId.value; let list = loadHabits(uid);
    if (name === 'add_habit') { list = addHabit(list, a.name, a.schedule); saveHabits(uid, list); return { habits: habitSummary(list, localDateStr()) }; }
    if (name === 'log_habit') { const r = logHabit(list, a.name, localDateStr(), a.done); if (!r.habit) return { error: `No habit called ${a.name}. Add it first?` }; saveHabits(uid, r.list); return { habit: habitSummary([r.habit], localDateStr())[0] }; }
    return { habits: habitSummary(list, localDateStr()) }; },
  placeReminder: async ({ title, place, saveHere }) => { const KEYP = `cn.places.${userId.value}`; let places = {}; try { places = JSON.parse(localStorage.getItem(KEYP) || '{}') || {}; } catch (e) { /* ignore */ }
    if (saveHere || !places[place]) { const here = await clingNative.currentLocation(); if (!here || here.error || !Number.isFinite(here.lat)) return { error: nativeAvailable() ? `I couldn't get your location${here && here.error ? ` (${here.error})` : ''}. Be at ${place} and say "save this place as ${place}".` : 'Place reminders need the iPhone app.' };
      if (!saveHere && !places[place]) return { error: `I don't know where "${place}" is yet. Are you there now? Then ask me to save this place as ${place}.` };
      places[place] = { lat: here.lat, lng: here.lng }; try { localStorage.setItem(KEYP, JSON.stringify(places)); } catch (e) { /* ignore */ } }
    const p = places[place]; const r = await clingNative.addGeofence({ id: `${place}-${Date.now()}`, lat: p.lat, lng: p.lng, radius: 150, body: title, repeats: false });
    return r.error ? { error: r.error } : { ok: true }; },
  lockByName: (name, a) => lockByName(name, a),
  setAlarm: async ({ time, date, title }) => { // same plugin as the boss alarm / wake alarm
    if (!alarmPluginAvailable()) return { error: 'Alarms need the iPhone app. On the web, add a timed task instead and the app will remind you.' };
    const auth = await clingAlarm.requestAuthorization().catch(() => ({})); if (auth && auth.status === 'denied') return { error: 'Alarm permission is off in Settings.' };
    const [y, mo, d] = (date || localDateStr()).split('-').map(Number); const [hh, mm] = time.split(':').map(Number); const at = new Date(y, mo - 1, d, hh, mm);
    if (at.getTime() <= Date.now()) return { error: 'That time has already passed.' };
    const r = await clingAlarm.scheduleOnce({ atMs: at.getTime(), title, snoozeMinutes: SNOOZE_MINUTES, sound: ALARM_SOUND });
    return r && r.scheduled ? { ok: true, id: r.id || null } : { error: "Alarm couldn't be set." }; },
  holiday: async ({ from, to }) => { // phase 2 holiday range -> streaks/{uid}.offDates
    const list = offRange(from, to, localDateStr()); if (!list.length || !userId.value) return { error: 'No days to take off.' };
    const ref0 = doc(db, 'streaks', userId.value); await setDoc(ref0, { offDates: arrayUnion(...list) }, { merge: true });
    const sd = await getDoc(ref0); if (sd.exists()) applyStreakState(sd.data()); return { summary: offLine(list), days: list.length }; },
  appLock: async (action) => {
    if (!lockAvailable()) return { error: 'App lock needs the iPhone app (iOS 16+).' };
    if (action === 'pick_apps') { const a0 = await clingLock.requestAuthorization(); if (a0.status !== 'approved') return { error: 'Screen Time permission was not given.' }; try { const r = await clingLock.pickApps(); if (r.saved) { try { localStorage.setItem(LOCK_PREF, '1'); } catch (e) { /* ignore */ } } syncAppLock(); return { saved: !!r.saved, apps: r.apps || 0 }; } catch (e) { const msg = (e && e.message) || 'Could not update locked apps.'; showNoteToast(msg, { error: true }); return { error: msg }; } }
    if (action === 'turn_off') { if (turnOffBlocked({ debt: eh.appLockDebt.value, now: Date.now(), live: liveDebtSession() })) return { error: TURN_OFF_BLOCKED_MSG, blocked: true }; try { localStorage.removeItem(LOCK_PREF); } catch (e) { /* ignore */ } await clingLock.stopLock(); return { summary: 'App lock off' }; }
    if (action === 'emergency_unlock') return emergencyUnlock();
    return { ...(await clingLock.status()), enabled: lockEnabled() };
  },
  deleteTask: (task) => deleteTask(agentIdx(task), { skipConfirm: true }),
  complete: (task) => toggleTaskCompletion(agentIdx(task)),
  startTimer: async (task, minutes) => { selectedTimerTaskIndex.value = agentIdx(task); selectedTimerHours.value = Math.floor(minutes / 60); selectedTimerMinutes.value = minutes % 60; await startTimer(); },
  bossCheckin: async (task, on) => { if (!!task.boss !== !!on) await setBoss(agentIdx(task), task); },
  startDay: async (hours) => { await confirmDayStart(hours); return ehStartError.value ? { error: ehStartError.value } : { target: eh.lock.value && eh.lock.value.target }; },
  setHours: (hours) => setDayLengthHours(hours), // the ONE "hours today" setting (also the DayStartPrompt preselection); the agent only calls it when asked
  setSetting: (k, on) => {
    if (k === 'sounds') { if (!!soundEnabled.value !== on) toggleSound(); }
    else if (k === 'boss_voice') setVoMuted(!on);
    else if (k === 'spoken_replies') { assistantSession.speak.value = on; saveAssistant(); }
  },
  navigate: (path) => { askOpen.value = path === '/home' ? askOpen.value : false; return _proRouter.push(path); },
  post: async ({ text, includeStats }) => {
    const u = auth.currentUser; if (!u) return { error: 'Not signed in.' };
    const C = await import('@/composables/useCommunity'); const cu = await import('@/utils/community');
    let prefs = {}; try { prefs = await C.loadPrefs(u.uid); } catch (e) { /* ignore */ }
    const gate = await C.communityPostGate(u.uid);
    if (!gate.ok) return { error: gate.error };
    const eula = Number(prefs.eulaVersion) >= cu.EULA_VERSION || localStorage.getItem(`cm.eula.${u.uid}`) === String(cu.EULA_VERSION);
    if (!eula) return { error: 'The user must accept the Community rules first: open the Community page once.' };
    let name = cu.displayNameOf(u.displayName); let avatar = cu.safeAvatar(u.photoURL);
    try { const { getPublicProfile } = await import('@/composables/usePublicProfile'); const p = await getPublicProfile(u.uid); if (p) { name = cu.displayNameOf(p.name || u.displayName); avatar = cu.safeAvatar(p.avatarURL || u.photoURL); } } catch (e) { /* ignore */ }
    const stats = includeStats ? await C.loadTodayStats(u.uid).catch(() => null) : null;
    await C.createPost({ uid: u.uid, name, avatar }, { text, stats });
    return { ok: true };
  },
});
watch(userId, (u) => { if (u) loadDayLengthHours().catch(() => {}); }, { immediate: true });
// Share today's done/wrapped state with the status pill (EightHourChrome), so it never says "Ready to start" after the day is over.
watch(() => [isViewingToday.value, !!daySession.value.ended, dayTasks.value.length, completedTaskCount.value], ([today, ended, n, done]) => {
  if (!today) return;
  homeDay.value = { dayKey: getTodayId(), wrapped: ended, allDone: n > 0 && done >= n };
}, { immediate: true });
watch(userId, (u) => { if (u) loadLockIn(true).then(maybeShowDayPrompt).catch(() => {}); }, { immediate: true });
// "Skip lock-in today" (start-day prompt): this date only, stored on users/{uid}.lockInSkipDate; the day still starts normally.
const skipLockIn = async () => {
  const dk = eh.phaseInfo.value.dayKey || ''; if (!userId.value || !dk) return;
  dayPromptOpen.value = false;
  try { await skipLockInToday(userId.value, dk); if (lockAvailable()) clingLock.setWakeSkip(localDateStr()).catch(() => {}); await ensureLegacyDayStarted(); } catch (e) { console.warn('skip lock-in:', e); }
};
watch([() => eh.phase.value, () => eh.phaseInfo.value.dayKey, userId, selectedDayIndex, () => lockInToday.value], maybeShowDayPrompt, { immediate: true });

// ── Shared auto-schedule (assistant tool + sergeant Replan): fits today's open tasks into free time; returns { plan, moves }.
async function autoScheduleToday({ writeCalendar = false } = {}) {
    const acc = await clingNative.calendarAccess(); const now = new Date(); const d1 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const busy = acc.granted ? busyToDay((await clingNative.busy(now.getTime(), d1)).busy, now) : [];
    const untilMin = (() => { const [h, m] = String(disciplineSettings.value.deadline || '22:00').split(':').map(Number); return (h || 22) * 60 + (m || 0); })();
    const r = autoSchedule(selectedDayRoutine.value.filter((t) => !t.completed && t.status !== 'wontdo'), busy, { nowMin: now.getHours() * 60 + now.getMinutes(), untilMin: Math.max(untilMin, now.getHours() * 60 + 60) });
    const moves = replanMoves(r.plan);
    for (const p of r.plan) { if (p.task.startTime === p.start) continue; await editTask(agentIdx(p.task), p.task, { startTime: p.start });
      if (writeCalendar && acc.granted) { const [h, m] = p.start.split(':').map(Number); const [eh2, em] = p.end.split(':').map(Number); const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        await clingNative.addEvent({ title: p.task.title, startMs: b.getTime() + (h * 60 + m) * 60000, endMs: b.getTime() + (eh2 * 60 + em) * 60000 }); } }
    return { ...r, moves, calendar: acc.granted ? 'used' : 'no access (free time = whole day)' };
}

// ── Sergeant long-press menu (plan phase 1) + interactive coach ──
const coachStep = ref(null); let coachLesson = null; let coachIdx = 0;
const coachState = () => loadCoach(userId.value);
const coachShow = () => { const st = coachLesson && coachLesson.steps[coachIdx]; coachStep.value = st || null;
  if (st && !voMuted.value && !document.hidden) speakLive(st.line); };
const coachStart = (trigger, opts = {}) => { if (coachLesson || !userId.value) return; const l = lessonFor(trigger, coachState(), opts); if (!l) return; coachLesson = l; coachIdx = 0; coachShow(); };
const coachEnd = () => { if (coachLesson) saveCoach(userId.value, markDone(coachState(), coachLesson.id)); coachLesson = null; coachStep.value = null; };
const coachSkipAll = () => { coachEnd(); saveCoach(userId.value, { ...coachState(), off: true }); showNoteToast('Tips off. Turn them on in the ☰ menu: Show me tips again.'); };
const coachSignal = (sig) => { if (!coachLesson || !stepMatches(coachStep.value, sig)) return; coachIdx++; if (coachIdx >= coachLesson.steps.length) coachEnd(); else coachShow(); };
const replayTips = () => { saveCoach(userId.value, { done: [], off: false }); coachLesson = null; coachStart('first-task-done', { force: true }); };
// ── What's next / roll a task (build 40): weighted pick from today's open tasks; one line in the boss bubble + voice, Start / Reroll.
const rollCtx = () => ({ now: new Date(), locked: !!eh.running.value, energy: (checkin.value && checkin.value.energy) || '' });
const bossRoll = (exclude = '') => {
  if (blockIfShut()) return null;
  const r = isViewingToday.value ? rollNext(selectedDayRoutine.value, { ...rollCtx(), exclude }) : { task: null, reason: 'no tasks' };
  const line = rollLine(r); const t = r.task;
  const actions = t ? [...(t.timerActive ? [] : [{ id: 'start', label: 'Start', run: () => rollStart(t) }]), ...(r.left > 1 ? [{ id: 'reroll', label: 'Reroll', run: () => bossRoll(rollKey(t)) }] : [])] : null;
  showNoteToast(line, { actions }); if (!voMuted.value && !document.hidden) speakLive(line);
  return r;
};
const rollStart = async (t) => {
  const i = selectedDayRoutine.value.indexOf(t); if (i < 0) { showNoteToast('That task is no longer in today\'s list.', { error: true }); return; }
  if (t.timerActive) return; // already running
  const m = Math.min(600, Math.max(1, Math.round(Number(t.estimateMin) || Number(t.minutes) || 25)));
  selectedTimerTaskIndex.value = i; selectedTimerHours.value = Math.floor(m / 60); selectedTimerMinutes.value = m % 60; await startTimer();
};
const sgSay = (line, opts) => { if (opts && opts.undo) showRepeatToast(line, opts); else showNoteToast(line); if (!voMuted.value && !document.hidden) speakLive(line); };
const onSergeantReplan = async (open, onUndo) => {
  const behind = behindMinutes(open); const snap = open.map((t) => ({ t, from: t.startTime || '' }));
  const r = await autoScheduleToday({ writeCalendar: false });
  sgSay(replanLine(r.moves || [], behind), (r.moves || []).length ? { undo: async () => { if (onUndo) onUndo();
    for (const x of snap) { const cur = selectedDayRoutine.value.find((t) => (t.createdAt || t.title) === (x.t.createdAt || x.t.title)); if (cur && (cur.startTime || '') !== x.from) await editTask(agentIdx(cur), cur, { startTime: x.from }); }
    showRepeatToast('Plan put back.'); } } : {});
  return r;
};
const onSergeant = async (id) => {
  if (!gatePro(_proRouter, 'ask')) return;
  coachSignal('sg-' + id);
  if (blockIfShut()) return;
  const open = (selectedDayRoutine.value || []).filter((t) => !t.completed && t.status !== 'wontdo');
  try {
    if (id === 'next') { bossRoll(); return; } // "What's next" in the hold menu = the boss rolls a task (Start / Reroll)
    if (id === 'critical') { const r = suggestNext(selectedDayRoutine.value, {}); const t = r && r.task; if (!t) { sgSay(criticalLine(null)); return; }
      if (t.important) { sgSay(criticalLine(t, true)); return; } const i = selectedDayRoutine.value.indexOf(t); if (i >= 0) await toggleTaskImportance(i); showRepeatToast(criticalLine(t, false)); return; }
    if (id === 'replan') { if (!isViewingToday.value || !open.length) { sgSay(nextLine(null)); return; } await onSergeantReplan(open); return; }
    if (id === 'off') { holidayOpen.value = true; return; }
    if (id === 'unlock') {
      if (!emergencyOn.value) { sgSay('Emergency unlock is off. You can turn it back on in Settings.'); return; }
      const typed = window.prompt(`Emergency unlock costs ${EMERGENCY_PENALTY} points today. Type ${UNLOCK_WORD} to open your apps.`);
      if (!unlockAccepted(typed)) { if (typed != null) sgSay('Not unlocked. Stay strong.'); return; }
      const r = await emergencyUnlock(); sgSay(r.summary); }
  } catch (e) { console.error('sergeant', id, e); showRepeatToast('That did not work. Try again.', { error: true }); }
};
// relevance triggers: behind schedule (checked each minute), Friday (holiday), on Home load
// Holiday mode: save a date range of days off (streak bridged, no freeze used)
const holidayOpen = ref(false);
const saveDaysOff = async (list) => {
  holidayOpen.value = false; if (!userId.value || !list || !list.length) return;
  try { const ref0 = doc(db, 'streaks', userId.value); await setDoc(ref0, { offDates: arrayUnion(...list) }, { merge: true });
    const sd = await getDoc(ref0); if (sd.exists()) applyStreakState(sd.data()); sgSay(offLine(list));
  } catch (e) { console.error('days off', e); showRepeatToast('That did not work. Try again.', { error: true }); }
};
// Boss alarm: per-task alarm through the wake-alarm plugin (AlarmKit + WakeAlarm Live Activity on iOS); tap again to cancel
const toggleTaskAlarm = async (task) => {
  try {
    const i = agentIdx(task);
    if (task.alarmAt) { if (task.alarmId) await clingAlarm.cancel(task.alarmId).catch(() => {}); await editTask(i, task, { alarmId: null, alarmAt: null }); showNoteToast('Alarm off.'); return; }
    if (!alarmPluginAvailable()) { showNoteToast('Alarms need the iPhone app.'); coachSignal('alarm-set'); return; }
    const auth = await clingAlarm.requestAuthorization().catch(() => ({})); if (auth && auth.status === 'denied') { showNoteToast('Alarm permission is off in Settings.', { error: true }); return; }
    const at = alarmAtFor(task, Date.now());
    const r = await clingAlarm.scheduleOnce({ atMs: at.getTime(), title: task.title, snoozeMinutes: SNOOZE_MINUTES, sound: ALARM_SOUND });
    if (!r || !r.scheduled) { showNoteToast(`Alarm couldn't be set. ${(r && (r.error || r.reason)) || 'The alarm plugin did not schedule it.'}`, { error: true }); return; }
    if ((await editTask(i, task, { alarmId: r.id || null, alarmAt: at.getTime() })) === false) {
      if (r.id) clingAlarm.cancel(r.id).catch(() => {});
      showRepeatToast(`Couldn't save the alarm on “${task.title || 'that task'}”.`, { error: true });
      return;
    }
    sgSay(alarmLine(task, at)); coachSignal('alarm-set');
  } catch (e) { console.error('task alarm', e); showRepeatToast((e && e.message) || 'That did not work. Try again.', { error: true }); }
};
const onCoachEvt = (e) => coachSignal(e && e.detail);
onMounted(() => window.addEventListener('cn:coach', onCoachEvt));
onBeforeUnmount(() => window.removeEventListener('cn:coach', onCoachEvt));
// Self-replanning day: 15+ min behind -> replan automatically, same Undo toast (rate-limited; backs off after an Undo)
const AUTO_KEY = () => `cn.autoReplan.${userId.value}`;
const autoState = () => { try { return JSON.parse(localStorage.getItem(AUTO_KEY()) || '{}'); } catch (e) { return {}; } };
const autoSave = (st) => { try { localStorage.setItem(AUTO_KEY(), JSON.stringify(st)); } catch (e) { /* ignore */ } };
let autoBusy = false;
const maybeAutoReplan = async () => {
  const open = (selectedDayRoutine.value || []).filter((t) => !t.completed && t.status !== 'wontdo');
  const st = autoState(); const c = coachState();
  if (!shouldAutoReplan({ behind: behindMinutes(open), started: !!(eh.running.value || !lockInToday.value), enabled: st.off !== true && !offToday.value,
    lastAt: st.lastAt || 0, undoneAt: st.undoneAt || 0, now: Date.now(), busy: autoBusy || !!coachLesson || !(c.off || (c.done || []).includes('replan')) })) return;
  autoBusy = true; autoSave({ ...st, lastAt: Date.now() });
  try { await onSergeantReplan(open, () => autoSave({ ...autoState(), undoneAt: Date.now() })); } finally { autoBusy = false; }
};
let coachTick = null;
onMounted(() => { coachTick = setInterval(() => { if (!isViewingToday.value || coachLesson) return;
  if (behindMinutes(selectedDayRoutine.value) >= 15) { coachStart('behind'); if (!coachLesson) maybeAutoReplan(); } else if (new Date().getDay() === 5) coachStart('friday'); }, 60000); });
onBeforeUnmount(() => clearInterval(coachTick));
</script>


<style scoped>
.rollover-banner { display: flex; align-items: center; gap: 6px; margin: 0 0 10px; padding: 10px 12px; border-radius: 14px; background: linear-gradient(90deg,#fff7ed,#fef3c7); border: 1px solid #fcd34d; }
.rollover-banner__body { flex: 1; text-align: left; background: none; border: 0; font-weight: 600; font-size: 13.5px; color: #92400e; cursor: pointer; }
.rollover-banner__x { background: none; border: 0; font-size: 20px; color: #92400e; cursor: pointer; padding: 0 4px; }
.day-load-error { margin: 0 0 8px; padding: 8px 10px; border-radius: 10px; background: rgba(210, 153, 34, .16); color: var(--c-warning, #d29922); font-size: 13px; }
.notification-popup {
  transition: opacity 0.5s ease-in-out;
}

.tasks-list {
  cursor: move;
}

.ghost {
  visibility: hidden;
}

.draggable {
  cursor: grab;
}

.drag {
  transform: rotate(5deg);
}

.streak-display {
  background-color: #fef3c7;
}

.badge-display span {
  font-size: 2rem;
}

.badge-icon {
  display: inline-block;
  font-size: 2rem;
  animation: pulse 1.5s infinite;
}

@keyframes pulse {
  50% {
    transform: scale(1.2);
  }
}

@keyframes spin {
}

.animate-spin-slow {
  animation: spin 3s linear infinite;
}

.streak-icon {
  animation: pulse 1.5s infinite;
  transition: transform 0.3s ease-in-out;
}

.streak-icon:hover {
  transform: scale(1.1);
}

@keyframes pulse {
  50% {
    transform: scale(1.1);
  }
}

@keyframes pulseWave {
  50% {
    height: 2rem;
  }
}

.animate-pulse {
  animation: pulseWave 1s ease-in-out infinite;
}

.delay-100 {
  animation-delay: 0.1s;
}

.delay-200 {
  animation-delay: 0.2s;
}

.delay-300 {
  animation-delay: 0.3s;
}

@keyframes conveyorScrollDown {
}

.animate-conveyor {
  animation: conveyorScrollDown 30s linear infinite;
  will-change: transform;
}

.animate-conveyor:hover {
  animation: none !important; /* Fully stops the animation */
  transform: translateY(0%) !important; /* Resets to natural position (top) */
}

@keyframes pulseSlow {
  50% {
    transform: scale(1.05);
    opacity: 0.85;
  }
}

.animate-pulse-slow {
  animation: pulseSlow 2s infinite;
}

@keyframes spinSlow {
}

.animate-spin-slow {
  display: inline-block;
  animation: spinSlow 2s linear infinite;
}
/* ── Fonts ── */
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');

/* ── Root ── */
.app-root {
  /* ── Design tokens (dark, Atlassian-style neutrals + blue accent) ── */
  --c-bg: #0B0D12;
  --c-surface: #12151C;
  --c-surface-2: #1A1E28;
  --c-border: #252B38;
  --c-border-strong: #3A4256;
  --c-text: #EEF1F7;
  --c-text-2: #B4BCCB;
  --c-text-3: #8791A5;
  --c-accent: #4F6FF0;
  --c-accent-hover: #3F5DDB;
  --c-accent-text: #8FA8FF;
  --c-accent-soft: #19224A;
  --c-accent-line: #34478F;
  --c-on-accent: #FFFFFF;
  --c-success: #3DDC97;
  --c-success-soft: #10261D;
  --c-success-line: #1E6B4A;
  --c-warn: #F5B83D;
  --c-warn-text: #F5C75F;
  --c-warn-soft: #2B2209;
  --c-warn-line: #7A5A12;
  --c-danger: #F87171;
  --c-danger-text: #FCA5A5;
  --c-danger-soft: #2E1517;
  --c-danger-line: #8F2A2A;
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px;
  --r: 10px; --r-lg: 16px; --r-pill: 999px;
  --shadow-1: 0 1px 0 rgba(255,255,255,.03) inset, 0 1px 2px rgba(0,0,0,.4);
  --shadow-2: 0 1px 0 rgba(255,255,255,.04) inset, 0 2px 4px rgba(0,0,0,.3), 0 12px 32px rgba(0,0,0,.45);
  --ease-out: cubic-bezier(.22,1,.36,1);
  --fs-xs: 11px; --fs-sm: 12px; --fs-md: 14px; --fs-lg: 16px; --fs-xl: 20px; --fs-2xl: 32px;
  --ring: 0 0 0 2px var(--c-accent-text);
  --font: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  min-height: 100vh;
  background: var(--c-bg);
  color: var(--c-text);
  font-family: var(--font);
  font-size: var(--fs-md);
  line-height: 20px;
  padding-bottom: 130px;
}
.app-root button, .app-root input, .app-root select, .app-root textarea { font-family: inherit; }
.app-root * { transition-timing-function: ease; }

.content-wrap {
  max-width: 540px;
  margin: 0 auto;
  padding: 1rem 1rem 2rem;
}

/* ── Splash ── */
.splash-screen {
  position: fixed;
  inset: 0;
  background: var(--c-bg, #0f0f11);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}
.splash-inner { text-align: center; }
.splash-app-icon { display: block; width: 64px; height: 64px; margin: 0 auto; border-radius: 14px; box-shadow: 0 4px 14px rgba(0,0,0,0.25); }
.splash-logo {
  font-size: 3rem;
  color: var(--c-warn, #F59E0B);
  margin-bottom: 1rem;
  animation: pulse 1.5s ease infinite;
}
.splash-title { font-size: 1.6rem; font-weight: 600; color: var(--c-text, #e8e6e1); margin: 0; }
.splash-sub { color: var(--c-text-3, #6b6a66); font-size: 0.9rem; margin: 0.5rem 0 1.5rem; }
.splash-loader { width: 180px; height: 2px; background: var(--c-border, #2a2a2e); border-radius: var(--r, 3px); margin: 0 auto; overflow: hidden; }
.splash-bar { height: 100%; background: var(--c-warn, #F59E0B); animation: load 2s ease infinite; }
@keyframes load { 50% { width: 80%; } }
@keyframes pulse { 50% { opacity: 0.5; } }

/* ── Header ── */
.btn-start { background: var(--c-success-soft, #14432a); color: var(--c-success, #4ade80); }

/* ── Calendar ── */
.calendar-section {
  background: var(--c-surface, #18181b);
  border: 1px solid var(--c-border, #2a2a2e);
  border-radius: var(--r, 3px);
  padding: 1rem 1.25rem;
  margin-bottom: 1rem;
}
.calendar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1rem;
}
.current-date-label { font-weight: 600; font-size: 0.95rem; }
.days-left-badge {
  font-size: 0.72rem;
  font-weight: 500;
  background: var(--c-surface-2, #1e1e22);
  border: 1px solid var(--c-border, #2a2a2e);
  border-radius: var(--r, 3px);
  padding: 3px 8px;
  color: var(--c-danger, #ef4444);
}

/* ── Progress ── */

/* ── Modals ── */

/* ── Form fields ── */
.field-group--row { display: flex; align-items: center; justify-content: space-between; }

/* ── Buttons ── */

.toggle-btn {
  background: var(--c-surface-2, #1e1e22);
  border: 1px solid var(--c-border, #2a2a2e);
  border-radius: var(--r, 3px);
  padding: 6px 12px;
  color: var(--c-text-3, #6b6a66);
  cursor: pointer;
  transition: all 0.2s;
}
.toggle-btn--on { background: var(--c-accent-soft, #1e2a3a); border-color: var(--c-accent, #378ADD); color: var(--c-accent-text, #7fb8f5); }

/* ── Advanced / fade transition ── */
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

/* ── Task Detail ── */

/* ── Labels ── */

/* ── Fullscreen celebration ── */
@keyframes pop { }

/* ── Image Preview ── */

/* ── Voice ── */
@keyframes waveUp { }

/* ── Task List ── */
.task-section { }

.tasks-list { display: flex; flex-direction: column; gap: 8px; }

/* ── Task Card ── */
.task-title {
  font-weight: 500;
  font-size: 0.9rem;
  cursor: pointer;
  color: var(--c-text, #e8e6e1);
  transition: color 0.15s;
}
.task-title:hover { color: var(--c-accent-text, #7fb8f5); }
.task-status--pending { background: var(--c-warn-soft, #2a2a12); color: var(--c-warn-text, #ca8a04); border: 1px solid var(--c-warn-line, #3a3a1a); }

/* ── Idle State ── */

/* ── Won't Do ── */

/* ── FAB ── */
@keyframes ping { }
.time-summary-card {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 12px;
  padding: 16px;
  margin: 16px 0;
  border-radius: var(--r, 3px);
  background: var(--c-surface, #111827);
  color: white;
}

.time-summary-card div {
  background: rgba(255,255,255,0.08);
  padding: 12px;
  border-radius: var(--r, 3px);
  text-align: center;
}

.time-summary-card span {
  display: block;
  font-size: 12px;
  color: var(--c-text-2, #9ca3af);
}

.time-summary-card strong {
  font-size: 18px;
}

.picker-column {
  flex: 1;
}

.picker-select {
  width: 100%;
  height: 180px;
  overflow-y: auto;
  font-size: 20px;
  text-align: center;
  border-radius: var(--r, 3px);
  padding: 10px;
}

/* ── Planning / polish additions ── */
button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, [tabindex]:focus-visible {
  outline: 2px solid var(--c-accent-text); outline-offset: 1px;
}
.cap-warning { background: var(--c-warn-soft, #3a2d0a); border: 1px solid var(--c-warn-line, #92400e); color: var(--c-warn-text, #fde68a); border-radius: var(--r, 3px); padding: 0.75rem; font-size: 0.82rem; line-height: 1.5; margin-top: 0.75rem; }

/* ── Jira-style layout polish ── */
.calendar-section { background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r); box-shadow: var(--shadow-1); padding: var(--sp-3) var(--sp-4); margin-bottom: var(--sp-4); }
.current-date-label { font-size: var(--fs-lg); font-weight: 600; }
.days-left-badge { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; background: var(--c-danger-soft); border: 1px solid var(--c-danger-line); border-radius: var(--r); padding: 0 6px; line-height: 18px; color: var(--c-danger-text); }
.tasks-list { gap: var(--sp-1); }
.toggle-btn { border-radius: var(--r); font-size: var(--fs-md); }
.btn-start { background: var(--c-success-soft); color: var(--c-success); }
.cap-warning { border-radius: var(--r); font-size: var(--fs-sm); }
.time-summary-card { background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r); gap: var(--sp-2); padding: var(--sp-3); margin: var(--sp-3) 0; }
.time-summary-card div { background: var(--c-surface-2); border-radius: var(--r); padding: var(--sp-2); }
.time-summary-card span { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--c-text-3); }
.time-summary-card strong { font-size: var(--fs-lg); }
.splash-logo, .splash-bar { color: var(--c-accent-text); }
.splash-bar { background: var(--c-accent); }
@media (max-width: 600px) { .content-wrap { padding: var(--sp-3) var(--sp-2) var(--sp-5); } .time-summary-card { grid-template-columns: repeat(2, 1fr); } }


/* ── Mobile-first dark redesign ── */
.app-root { -webkit-tap-highlight-color: transparent; }
.content-wrap { padding: var(--sp-5) var(--sp-4) var(--sp-5); }
.calendar-section { background: none; border: none; box-shadow: none; padding: 0; margin-bottom: var(--sp-3); }
.hero { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-3); }
.hero-text { min-width: 0; }
.hero-date { margin: 0 0 var(--sp-2); font-family: 'JetBrains Mono', monospace; font-size: var(--fs-xs); letter-spacing: .08em; text-transform: uppercase; color: var(--c-text-3); }
.hero-title { margin: 0; font-size: var(--fs-2xl); line-height: 1.1; font-weight: 800; letter-spacing: -.02em; color: var(--c-text); }
.hero-sub { margin: var(--sp-2) 0 0; font-size: var(--fs-md); color: var(--c-text-2); }
.bg-pill { display: inline-flex; align-items: center; gap: 8px; margin-top: 10px; min-height: 40px; padding: 0 14px; border-radius: 999px; border: 1.5px solid #6b8cff; background: rgba(79,111,240,.22); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
.bg-pill:active { transform: scale(.97); }
.bg-pill-sub { font-weight: 400; font-size: 11px; color: #b9c6ee; }
.hero-menu { position: relative; flex-shrink: 0; }
.hero-menu-btn { width: 44px; height: 44px; border-radius: 50%; background: var(--c-surface-2); border: 1px solid var(--c-border-strong); color: var(--c-text); cursor: pointer; font-size: var(--fs-lg); }
.hero-menu-btn:hover { background: var(--c-border); }
.hero-menu-pop { position: absolute; right: 0; top: 52px; z-index: 30; min-width: 190px; padding: var(--sp-1); background: var(--c-surface-2); border: 1px solid var(--c-border-strong); border-radius: var(--r-lg); box-shadow: 0 8px 24px rgba(0,0,0,.5); }
.hero-menu-item { display: block; width: 100%; min-height: 40px; text-align: left; padding: 0 var(--sp-3); background: none; border: none; border-radius: var(--r); color: var(--c-text); font-size: var(--fs-md); cursor: pointer; }
.hero-menu-item:hover { background: var(--c-border); }
a.hero-menu-item { display: block; text-decoration: none; color: inherit; }
.tasks-list { gap: var(--sp-2); }
.cap-warning, .load-summary { border-radius: var(--r-lg); }
@media (min-width: 700px) { .content-wrap { padding-top: 40px; } .hero-title { font-size: 40px; } }
</style>




<style>
/* Respect the OS "reduce motion" setting: no transitions or animations anywhere in the app. */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; animation-delay: 0s !important; transition-duration: 0.001ms !important; transition-delay: 0s !important; scroll-behavior: auto !important; }
}
.filter-empty { text-align: center; color: var(--c-text-3, #6b6a66); font-size: 0.875rem; padding: 1.5rem 0; margin: 0; }
/* Dark scrollbars for the home view and its modals (unscoped: modal boxes live in child components). */
.app-root, .app-root * { scrollbar-width: thin; scrollbar-color: var(--c-border-strong, #454f59) var(--c-surface, #22272b); }
.app-root *::-webkit-scrollbar { width: 10px; height: 10px; }
.app-root *::-webkit-scrollbar-track { background: var(--c-surface, #22272b); }
.app-root *::-webkit-scrollbar-thumb { background: var(--c-border-strong, #454f59); border-radius: 6px; border: 2px solid var(--c-surface, #22272b); }
.app-root *::-webkit-scrollbar-thumb:hover { background: var(--c-text-3, #8c9bab); }
.app-root *::-webkit-scrollbar-corner { background: var(--c-surface, #22272b); }
.app-root { color-scheme: dark; }

/* Bottom padding so the floating Add bar (~88px + safe area) never covers the last rows */
.app-root .content-wrap { padding-bottom: calc(140px + env(safe-area-inset-bottom)); }
/* No text-selection highlight while dragging a card; inputs/editors stay selectable */
.app-root.is-dragging, .app-root.is-dragging * { user-select: none; -webkit-user-select: none; }
.app-root.is-dragging input, .app-root.is-dragging textarea { user-select: text; -webkit-user-select: text; }

/* ── Premium polish layer (doubled class selectors win over scoped child rules) ── */
.app-root { background: radial-gradient(120% 60% at 50% -10%, rgba(79,111,240,.10), transparent 60%), var(--c-bg); font-feature-settings: 'cv11', 'ss01'; -webkit-font-smoothing: antialiased; }
.app-root .hero-title { background: linear-gradient(180deg, #fff, #C9D2EA); -webkit-background-clip: text; background-clip: text; color: transparent; }
.app-root .hero-date { color: var(--c-text-3); }
.app-root .hero-menu-btn { box-shadow: var(--shadow-1); transition: background .2s var(--ease-out), transform .2s var(--ease-out); }
.app-root .hero-menu-btn:hover { transform: translateY(-1px); }
.app-root .hero-menu-btn:active { transform: scale(.94); }
.app-root .hero-menu-pop { box-shadow: var(--shadow-2); animation: popIn .18s var(--ease-out); transform-origin: top right; }
.app-root .hero-menu-item { min-height: 44px; }
.app-root .hero-menu-item:active { background: var(--c-border-strong); }
@keyframes popIn { from { opacity: 0; transform: translateY(-4px) scale(.97); } }
@keyframes riseIn { from { opacity: 0; transform: translateY(6px); } }
.app-root .tasks-list > * { animation: riseIn .35s var(--ease-out) backwards; }

/* Week strip */
.app-root .day-tabs.day-tabs { gap: 6px; padding: 6px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: calc(var(--r-lg) + 4px); box-shadow: var(--shadow-1); margin: var(--sp-4) 0; }
.app-root .day-tab.day-tab { min-height: 56px; border-radius: 14px; transition: background .2s var(--ease-out), color .2s, transform .15s; }
.app-root .day-tab.day-tab:active { transform: scale(.95); }
.app-root .day-tab--selected.day-tab--selected, .app-root .day-tab--selected.day-tab--selected:hover { background: linear-gradient(180deg, #5F7EF7, #4563E6); box-shadow: 0 6px 16px rgba(79,111,240,.45), 0 1px 0 rgba(255,255,255,.25) inset; }

/* Progress card */
.app-root .progress-section.progress-section { background: linear-gradient(180deg, var(--c-surface-2), var(--c-surface)); border-color: var(--c-border); border-radius: calc(var(--r-lg) + 4px); box-shadow: var(--shadow-2); padding: var(--sp-5) var(--sp-4); }
.app-root .progress-pct.progress-pct { background: linear-gradient(180deg, #A9BBFF, var(--c-accent)); -webkit-background-clip: text; background-clip: text; color: transparent; }
.app-root .ring-fill.ring-fill { filter: drop-shadow(0 0 6px rgba(79,111,240,.6)); }
.app-root .milestone-dot--reached.milestone-dot--reached { box-shadow: 0 0 0 3px rgba(79,111,240,.15); }

/* Streak + stats */
.app-root .home-notice { margin: var(--sp-3) 0 0; }
.app-root .btn-day.btn-day { min-height: 44px; border-radius: 12px; box-shadow: var(--shadow-1); transition: background .2s var(--ease-out), border-color .2s, transform .15s; }
.app-root .btn-day.btn-day:active { transform: scale(.97); }
.app-root .stats-bar.stats-bar { padding: var(--sp-3) 0; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-lg); box-shadow: var(--shadow-1); }
.app-root .stat-label.stat-label { text-transform: uppercase; letter-spacing: .06em; font-size: 10px; font-weight: 600; }
.app-root .stat-val.stat-val { font-size: var(--fs-xl); letter-spacing: -.01em; margin-top: 4px; }

/* Task list + rows */
.app-root .task-count-label.task-count-label { font-size: 26px; line-height: 32px; letter-spacing: -.02em; }
.app-root .task-count-badge.task-count-badge { border: 1px solid var(--c-accent-line); }
.app-root .toggle-visibility.toggle-visibility { min-width: 44px; min-height: 44px; }
.app-root .sort-menu.sort-menu { box-shadow: var(--shadow-2); border-color: var(--c-border-strong); border-radius: var(--r-lg); animation: popIn .18s var(--ease-out); transform-origin: top right; }
.app-root .sort-select.sort-select { min-height: 44px; border-radius: var(--r); }
.app-root .task-card.task-card { padding: 10px var(--sp-3) 10px var(--sp-2); border-radius: 18px; background: linear-gradient(180deg, var(--c-surface-2), var(--c-surface)); box-shadow: var(--shadow-1); transition: transform .2s var(--ease-out), border-color .2s, box-shadow .2s, background .2s; }
.app-root .task-card.task-card:hover { border-color: var(--c-border-strong); box-shadow: var(--shadow-2); transform: translateY(-1px); }
.app-root .task-card.task-card:active { transform: scale(.995); }
.app-root .task-title.task-title { font-size: 15px; line-height: 22px; letter-spacing: -.005em; }
.app-root .task-play.task-play::before { box-shadow: 0 4px 12px rgba(79,111,240,.45); transition: background .2s, transform .2s var(--ease-out); }
.app-root .task-play.task-play:hover::before { transform: scale(1.08); }
.app-root .task-play.task-play:active::before { transform: scale(.92); }
.app-root .task-actions.task-actions { box-shadow: var(--shadow-2); animation: popIn .16s var(--ease-out); }
.app-root .coin-badge.coin-badge { border: 1px solid var(--c-warn-line); }

/* Add task bar */
.app-root .fab-group.fab-group { padding-top: var(--sp-5); }
.app-root .fab.fab { height: 56px; border-radius: 18px; letter-spacing: .005em; transition: transform .2s var(--ease-out), background .2s, box-shadow .2s; }
.app-root .fab-add.fab-add { background: linear-gradient(180deg, #5F7EF7, #4563E6); box-shadow: 0 10px 28px rgba(79,111,240,.45), 0 1px 0 rgba(255,255,255,.25) inset; }
.app-root .fab-add.fab-add:hover { transform: translateY(-1px); box-shadow: 0 14px 32px rgba(79,111,240,.55), 0 1px 0 rgba(255,255,255,.25) inset; }
.app-root .fab-voice.fab-voice { width: 56px; flex-basis: 56px; box-shadow: var(--shadow-2); }

/* Modals, inputs, buttons */
.app-root .modal-backdrop.modal-backdrop { background: rgba(5,7,11,.7); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.app-root .modal-box.modal-box { border-radius: 22px; border-color: var(--c-border-strong); box-shadow: 0 24px 64px rgba(0,0,0,.6), 0 1px 0 rgba(255,255,255,.05) inset; background: linear-gradient(180deg, var(--c-surface-2), var(--c-surface)); animation: sheetIn .28s var(--ease-out); }
@keyframes sheetIn { from { opacity: 0; transform: translateY(14px) scale(.98); } }
.app-root .modal-title.modal-title { font-size: var(--fs-xl); font-weight: 700; letter-spacing: -.01em; }
.app-root .modal-close.modal-close { min-width: 44px; min-height: 44px; border-radius: 50%; }
.app-root .modal-close.modal-close:hover { background: var(--c-border); }
.app-root .field-input.field-input, .app-root .field-select.field-select, .app-root .field-textarea.field-textarea { min-height: 44px; border-radius: 12px; padding: 8px 12px; background: var(--c-bg); border-color: var(--c-border-strong); transition: border-color .2s, box-shadow .2s, background .2s; }
.app-root .field-input.field-input:focus, .app-root .field-select.field-select:focus, .app-root .field-textarea.field-textarea:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px rgba(79,111,240,.28); }
.app-root .field-label.field-label { font-size: var(--fs-sm); font-weight: 600; letter-spacing: .02em; color: var(--c-text-2); }
.app-root .btn-primary.btn-primary, .app-root .btn-secondary.btn-secondary { min-height: 44px; height: auto; padding: 0 var(--sp-4); border-radius: 12px; font-weight: 600; transition: background .2s, transform .15s, box-shadow .2s; }
.app-root .btn-primary.btn-primary { background: linear-gradient(180deg, #5F7EF7, #4563E6); box-shadow: 0 4px 14px rgba(79,111,240,.35); }
.app-root .btn-primary.btn-primary:hover { filter: brightness(1.08); }
.app-root .btn-primary.btn-primary:active, .app-root .btn-secondary.btn-secondary:active { transform: scale(.97); }

/* Empty state */
.app-root .empty-state.empty-state { margin: var(--sp-4) 0; padding: var(--sp-5) var(--sp-4) 40px; border: 1px dashed var(--c-border-strong); border-radius: 22px; background: radial-gradient(80% 100% at 50% 0%, rgba(79,111,240,.08), transparent), var(--c-surface); }
.app-root .empty-icon.empty-icon { color: var(--c-accent-text); opacity: .8; }
.app-root .empty-title.empty-title { color: var(--c-text); font-size: var(--fs-xl); font-weight: 700; }
.app-root .empty-sub.empty-sub { color: var(--c-text-2); }
.app-root .empty-add.empty-add { min-height: 48px; background: linear-gradient(180deg, #5F7EF7, #4563E6); box-shadow: 0 6px 18px rgba(79,111,240,.4); }

@media (max-width: 480px) { .app-root .modal-box.modal-box { border-radius: 22px 22px 0 0; padding-bottom: env(safe-area-inset-bottom); } }
.disc-warning { margin: 8px 0; padding: 10px 14px; border-radius: var(--r-lg, 16px); font-weight: 600; background: var(--c-warn-soft, #2B2209); border: 1px solid var(--c-warn-line, #7A5A12); color: var(--c-warn-text, #F5C75F); }
.disc-warning--30m { background: var(--c-danger-soft, #2E1517); border-color: var(--c-danger-line, #8F2A2A); color: var(--c-danger-text, #FCA5A5); animation: discPulse 1.2s ease-in-out infinite; }
@keyframes discPulse { 50% { opacity: .65; } }
.app-root.theme-ember { --c-primary: #ea580c; --c-primary-soft: #ffedd5; --c-warn: #dc2626; }
.app-root.theme-ocean { --c-primary: #0284c7; --c-primary-soft: #e0f2fe; --c-success: #0d9488; }
.repeat-toast { position: fixed; left: 50%; bottom: 140px; transform: translateX(-50%); z-index: 9001; background: #111827; color: #fff; padding: 9px 14px; border-radius: 10px; font-size: .9rem; box-shadow: 0 4px 12px rgba(0,0,0,.25); max-width: 90vw; }
.repeat-toast--err { background: #b91c1c; }
.more-hidden { display: block; width: 100%; margin: 8px 0 4px; min-height: 40px; padding: 8px 12px; border-radius: 12px; border: 1px dashed var(--c-border, #2a2a2e); background: transparent; color: var(--c-text-2, #b0b0b0); font-weight: 600; font-size: .9rem; text-align: center; }
.more-hidden__why { font-weight: 400; opacity: .8; }
.repeat-toast button { margin-left: 10px; color: #fbbf24; font-weight: 700; background: none; border: none; min-height: 32px; }
.voice-toasts { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 9000; display: flex; flex-direction: column; gap: 6px; }
.voice-toast { background: #111827; color: #fff; padding: 8px 12px; border-radius: 10px; font-size: .9rem; box-shadow: 0 4px 12px rgba(0,0,0,.25); }
.voice-toast button { margin-left: 10px; color: #fbbf24; font-weight: 700; background: none; border: none; }

/* ══ v2 skin: navy night theme matching the target mockup (wins via tripled selectors) ══ */
.app-root.app-root.app-root {
  --c-bg: #070D1C; --c-surface: #0C1630; --c-surface-2: #12203F; --c-border: #1A2846; --c-border-strong: #2A3C66;
  --c-text: #F2F5FC; --c-text-2: #A9B4CC; --c-text-3: #7180A0;
  --c-accent: #2F6FFF; --c-accent-hover: #4A82FF; --c-accent-text: #4F95FF; --c-accent-soft: #10204A; --c-accent-line: #24448F;
  --r-lg: 18px;
  background: var(--c-bg);
}
.app-root .content-wrap.content-wrap { max-width: 560px; padding: 0 16px calc(140px + env(safe-area-inset-bottom)); }
.app-root .calendar-section.calendar-section { position: relative; padding-top: 20px; }
.app-root .hero-scene { position: absolute; z-index: 0; top: 0; left: -16px; right: -16px; height: 330px; pointer-events: none;
  background: linear-gradient(180deg, rgba(7,13,28,.25), rgba(7,13,28,0) 40%, var(--c-bg) 96%), var(--hero-img, url('~@/assets/hero-forest.jpg')) 72% 30% / cover no-repeat; }
.app-root .calendar-section > :not(.hero-scene) { position: relative; z-index: 1; }
@media (min-width: 600px) { .app-root .hero-scene { border-radius: 0 0 28px 28px; } }
.app-root .hero.hero { padding: 4px 0 0; }
.app-root .hero-date.hero-date { color: #6FA2FF; font-size: 12px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; font-family: inherit; }
.app-root .hero-title.hero-title { font-size: 34px; line-height: 40px; font-weight: 800; letter-spacing: -.02em; background: none; color: #fff; -webkit-text-fill-color: #fff; margin: 4px 0 2px; }
.app-root .hero-accent { color: #3D8BFF; -webkit-text-fill-color: #3D8BFF; }
.app-root .hero-sub.hero-sub { color: var(--c-text-2); font-size: 15px; }
.app-root .hero-menu-btn.hero-menu-btn { background: rgba(12,22,48,.6); border: 1px solid var(--c-border-strong); backdrop-filter: blur(6px); }
.app-root .hero-menu-meta { color: var(--c-text-3); font-size: 12px; }
/* week strip */
.app-root .day-tabs.day-tabs.day-tabs { gap: 0; padding: 6px; background: rgba(12,22,48,.78); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border: 1px solid var(--c-border-strong); border-radius: 18px; margin: 18px 0 14px; }
.app-root .day-tab.day-tab.day-tab { min-height: 60px; border-radius: 12px; position: relative; }
.app-root .day-tab.day-tab.day-tab + .day-tab::before { content: ''; position: absolute; left: 0; top: 14px; bottom: 14px; border-left: 1px solid var(--c-border); }
.app-root .day-tab--selected.day-tab--selected.day-tab--selected { background: linear-gradient(180deg, #2F7BFF, #1C5BE8); box-shadow: 0 8px 22px rgba(47,111,255,.45), inset 0 0 0 1px rgba(255,255,255,.18); }
.app-root .day-tab--selected.day-tab--selected.day-tab--selected::before, .app-root .day-tab--selected + .day-tab::before { display: none; }
.app-root .day-tab-name { text-transform: uppercase; font-size: 11px; letter-spacing: .06em; }
.app-root .day-tab-date { font-size: 18px; font-weight: 700; }
/* progress card */
.app-root .progress-section.progress-section.progress-section { padding: 0; background: linear-gradient(135deg, rgba(18,32,63,.95), rgba(10,20,44,.95)); border: 1px solid var(--c-border-strong); border-radius: 18px; box-shadow: 0 12px 32px rgba(0,0,0,.35); }
.app-root .progress-pct.progress-pct.progress-pct { background: none; -webkit-text-fill-color: #fff; color: #fff; }
.app-root .ring-fill.ring-fill { filter: none; }
.app-root .stat-val.stat-val.stat-val { white-space: nowrap; }
@media (max-width: 430px) { .app-root .stats-bar .stat-icon { display: none; } .app-root .stats-bar .stat { padding: 4px 6px; } }
/* notices + boss */
.app-root .home-notice.home-notice { margin: 12px 0 0; }
/* Today header */
.app-root .task-list-header.task-list-header { padding: 18px 0 10px; }
.app-root .task-count-label.task-count-label { font-size: 28px; font-weight: 800; }
.app-root .task-count-badge.task-count-badge { background: var(--c-accent-soft); color: #7FB0FF; border: 1px solid var(--c-accent-line); font-family: inherit; padding: 3px 12px; }
.app-root .toggle-visibility.toggle-visibility { width: 44px; min-width: 44px; height: 44px; border-radius: 50%; background: var(--c-surface); border: 1px solid var(--c-border-strong); color: var(--c-text); margin-left: 8px; padding: 0; }
.app-root .toggle-visibility.toggle-visibility:hover { background: var(--c-surface-2); }
/* task rows */
.app-root .tasks-list.tasks-list > * + * { margin-top: 10px; }
.app-root .task-card.task-card.task-card { align-items: center; gap: 10px; padding: 12px 8px 12px 6px; border-radius: 16px; background: linear-gradient(180deg, #0F1B38, #0B1530); border: 1px solid var(--c-border); box-shadow: none; transform: none; }
.app-root .task-card.task-card.task-card:hover { border-color: var(--c-border-strong); }
.app-root .task-card--next.task-card--next.task-card--next { border-color: #2A5BD6; border-left: 3px solid #3D8BFF; background: linear-gradient(90deg, rgba(47,111,255,.18), rgba(15,27,56,.9) 60%); box-shadow: 0 8px 28px rgba(47,111,255,.18); }
.app-root .task-card--important.task-card--important.task-card--important:not(.task-card--next) { border-left: 3px solid var(--c-danger); }
.app-root .task-left.task-left.task-left { gap: 6px; align-items: center; }
.app-root .task-avatar.task-avatar.task-avatar { width: 18px; height: 44px; opacity: .55; font-size: 13px; }
.app-root .task-check.task-check.task-check { width: 36px; height: 36px; margin: 0; font-size: 24px; color: #3A4D78; }
.app-root .task-check--done.task-check--done.task-check--done { color: var(--c-success); }
.app-root .task-cat { width: 40px; height: 40px; flex-shrink: 0; border-radius: 11px; display: grid; place-items: center; font-size: 17px; color: #fff; }
.app-root .task-cat--blue { background: linear-gradient(180deg, #2F7BFF, #1C55D8); }
.app-root .task-cat--purple { background: linear-gradient(180deg, #7B5BE6, #5A3BC2); color: #E4DAFF; }
.app-root .task-cat--teal { background: linear-gradient(180deg, #16A79A, #0D7C74); }
.app-root .task-cat--red { background: linear-gradient(180deg, #A9364A, #7E2335); color: #FFC9D2; }
.app-root .task-cat--green { background: linear-gradient(180deg, #2DB36F, #1C8650); }
.app-root .task-cat--amber { background: linear-gradient(180deg, #E3A12B, #B97A12); }
.app-root .task-upnext { order: 0 !important; margin: 0; font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #5B9BFF; }
.app-root .task-title.task-title.task-title { font-size: 16px; font-weight: 600; color: var(--c-text); }
.app-root .task-sub { order: 2 !important; margin: 0; font-size: 13px; color: var(--c-text-2); }
.app-root .task-body > .task-reminder { order: 3; }
.app-root .task-body > .task-meta-row { order: 4; }
.app-root .task-meta-row:not(:has(.task-status)) .importance-btn:not([aria-pressed="true"]) { display: none; }
.app-root .task-chevron.task-chevron.task-chevron { display: none; }
.app-root .task-play-wrap { display: flex; flex-direction: column; align-items: center; gap: 0; }
.app-root .task-play.task-play.task-play { width: 44px; height: 40px; color: var(--c-text); }
.app-root .task-play.task-play.task-play { color: #fff; }
.app-root .task-play.task-play.task-play::before { width: 40px; height: 40px; border: 0; background: linear-gradient(180deg, #3D8BFF, #1F5FEA); box-shadow: 0 3px 10px rgba(47,111,255,.4); }
.app-root .task-play--primary.task-play--primary.task-play--primary::before { box-shadow: 0 0 0 3px rgba(61,139,255,.28), 0 6px 18px rgba(47,111,255,.55); }
.app-root .task-pts { font-size: 11px; font-weight: 700; color: #F5C542; line-height: 12px; }
.app-root .task-more.task-more.task-more { width: 36px; color: var(--c-text-2); }
.app-root .task-card--completed.task-card--completed .task-cat { filter: grayscale(.7); opacity: .7; }
/* completed section */
.app-root .done-section { margin-top: 12px; }
.app-root .done-toggle { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 8px; background: none; border: 0; color: var(--c-text-2); font-size: 15px; cursor: pointer; }
.app-root .done-toggle .done-eye { margin-left: auto; color: var(--c-text); }
.app-root .done-toggle:hover { color: var(--c-text); }
/* stats + fab */
.app-root .stats-bar.stats-bar.stats-bar { display: flex; padding: 8px; background: linear-gradient(180deg, #0F1B38, #0B1530); border: 1px solid var(--c-border); border-radius: 16px; }
.app-root .stat-label.stat-label.stat-label { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 400; margin: 0; }
.app-root .stat-val.stat-val.stat-val { font-size: 16px; margin: 0; }
.app-root .fab.fab.fab, .app-root .fab.fab.fab span { font-family: var(--font); }
.app-root .fab-add.fab-add.fab-add { background: linear-gradient(90deg, #1E5BFF, #2F7BFF 60%, #3C8CFF); border-radius: 16px; font-size: 18px; font-weight: 700; text-transform: none; box-shadow: 0 10px 30px rgba(47,111,255,.45); }
.app-root .fab-voice.fab-voice.fab-voice { background: #0F1B38; border: 1px solid var(--c-border-strong); border-radius: 16px; color: #fff; }
.app-root .fab-group.fab-group { background: linear-gradient(to top, var(--c-bg) 60%, transparent); }
@media (min-width: 768px) { .app-root .hero-title.hero-title { font-size: 40px; line-height: 46px; } }

/* v2 rows: right controls pinned top-right so details (chips, notes, labels) use the full card width */
.app-root .task-card.task-card.task-card { position: relative; align-items: flex-start; padding: 12px 8px 12px 4px; }
.app-root .task-left.task-left.task-left { align-self: flex-start; gap: 4px; }
.app-root .task-avatar.task-avatar.task-avatar { width: 14px; height: 40px; }
.app-root .task-right.task-right.task-right { position: absolute; top: 10px; right: 6px; margin: 0; }
.app-root .task-body.task-body.task-body { padding-top: 0; }
.app-root .task-body > .task-upnext, .app-root .task-body > .task-title-row, .app-root .task-body > .task-sub { padding-right: 84px; }
.app-root .task-title.task-title.task-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; line-height: 21px; }
.app-root .task-title-row.task-title-row { flex-wrap: wrap; row-gap: 2px; }
.app-root .task-body > .task-chips.task-chips { flex: 1 1 100%; flex-wrap: wrap; justify-content: flex-start; }
.app-root .task-body > .task-meta-row { flex: 0 0 auto; }
.app-root .task-note-preview, .app-root .task-next, .app-root .task-reminder { font-size: 12px; color: var(--c-text-2); }
.app-root .task-labels.task-labels { display: flex; flex-wrap: wrap; gap: 4px; }
@media (max-width: 400px) {
  .app-root .task-cat { width: 34px; height: 34px; font-size: 15px; border-radius: 10px; }
  .app-root .task-check.task-check.task-check { width: 30px; height: 34px; font-size: 22px; }
  .app-root .task-more.task-more.task-more { width: 28px; }
  .app-root .task-body > .task-upnext, .app-root .task-body > .task-title-row, .app-root .task-body > .task-sub { padding-right: 76px; }
}

/* Header menu must sit above the week strip / cards (they create their own stacking contexts) */
.app-root .calendar-section > .hero.hero { z-index: 50; }
.app-root .hero-menu-pop.hero-menu-pop { z-index: 1000; background: #13203F; border: 1px solid var(--c-border-strong); box-shadow: 0 16px 40px rgba(0,0,0,.65); backdrop-filter: none; }
.app-root .hero-menu-item.hero-menu-item { color: var(--c-text); background: transparent; }
.app-root .hero-menu-item.hero-menu-item:hover { background: #1A2A52; }
/* Room for the fixed Add Task bar + iOS home indicator so the last rows / empty state stay visible */
.app-root .content-wrap.content-wrap { padding-bottom: calc(24px + env(safe-area-inset-bottom)); }
.app-root .fab-group.fab-group { padding-bottom: calc(12px + env(safe-area-inset-bottom)); }

/* ══ v3: pixel-close mockup layout ══ */
body.home-v2 .app-topbar { position: absolute; top: 0; left: 0; right: 0; z-index: 60; background: transparent; border-bottom: 0; pointer-events: none; }
.app-shell .app-topbar-inner > *, .app-shell .app-topbar aside { pointer-events: auto; }
@media (min-width: 768px) { body.home-v2.sidebar-open .app-topbar { left: 16rem; } }
.app-root .calendar-section.calendar-section { padding-top: calc(60px + env(safe-area-inset-top)); }
.app-root .hero-scene.hero-scene { top: 0; height: calc(360px + env(safe-area-inset-top)); left: -16px; right: -16px;
  background: linear-gradient(180deg, rgba(7,13,28,.15), rgba(7,13,28,0) 35%, rgba(7,13,28,.55) 75%, var(--c-bg) 98%), var(--hero-img, url('~@/assets/hero-forest.jpg')) 72% 30% / cover no-repeat; }
.app-root .hero.hero { display: flex; align-items: flex-start; justify-content: space-between; padding: 0; }
.app-root .hero-date.hero-date { margin: 0; font-size: 13px; letter-spacing: .16em; color: #5E9BFF; }
.app-root .hero-title.hero-title { font-size: 36px; line-height: 42px; margin: 4px 0 2px; }
.app-root .hero-sub.hero-sub { margin: 0; font-size: 16px; color: #B7C2DA; }
.app-root .hero.hero { position: relative; }
.app-root .hero-text { flex: 1 1 100%; min-width: 0; }
.app-root .hero-menu.hero-menu { position: absolute; right: 0; top: 22px; display: flex; gap: 8px; }
.app-root .hero-menu-btn.hero-menu-btn { width: 44px; height: 44px; border-radius: 50%; font-size: 14px; color: #C9D5F0; background: rgba(12,22,48,.55); border: 1px solid rgba(90,120,190,.35); box-shadow: none; position: relative; }
.app-root .hero-badge { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: #2F6FFF; color: #fff; font-size: 11px; font-weight: 700; line-height: 18px; text-align: center; border: 2px solid #070D1C; }
.app-root .hero-badge--alert { background: #EF4444; }
.app-root .hero-menu-pop.hero-menu-pop { position: fixed; top: calc(64px + env(safe-area-inset-top)); left: 12px; right: 12px; max-width: 420px; margin-left: auto; max-height: 72vh; overflow-y: auto; padding: 10px; border-radius: 18px; }
@media (min-width: 768px) { .app-root .hero-menu-pop.hero-menu-pop { position: absolute; top: 44px; left: auto; right: 0; width: 380px; } }
.app-root .hero-notices { display: flex; flex-direction: column; gap: 8px; padding-bottom: 8px; margin-bottom: 6px; border-bottom: 1px solid var(--c-border); }
.app-root .hero-notices:empty { display: none; }
.app-root .hero-notices .home-notice.home-notice { margin: 0; }
.app-root .hero-menu-items { display: flex; flex-direction: column; }
/* week strip proportions */
.app-root .day-tabs.day-tabs.day-tabs { margin: 18px 0 12px; padding: 5px; border-radius: 16px; }
.app-root .day-tab.day-tab.day-tab { min-height: 62px; }
.app-root .day-tab-name.day-tab-name { font-size: 12px; font-weight: 500; color: #A9B4CC; }
.app-root .day-tab--selected .day-tab-name { color: #fff; }
.app-root .day-tab-date.day-tab-date { font-size: 20px; font-weight: 700; color: #F2F5FC; margin-top: 2px; }
/* progress card */
.app-root .progress-section.progress-section.progress-section { border-radius: 16px; }
.app-root .progress-top.progress-top { min-height: 118px; padding: 14px 14px 12px; }
.app-root .progress-copy.progress-copy { align-self: stretch; display: flex; flex-direction: column; }
.app-root .milestone-row.milestone-row { margin-top: auto; padding-top: 10px; }
/* rows */
.app-root .task-list-header.task-list-header { padding: 16px 0 10px; }
.app-root .task-count-label.task-count-label { font-size: 30px; line-height: 34px; }
.app-root .tasks-list.tasks-list > * + * { margin-top: 8px; }
.app-root .task-card.task-card.task-card { min-height: 64px; padding: 10px 8px 10px 4px; border-radius: 14px; }
.app-root .task-card--next.task-card--next.task-card--next { min-height: 84px; }
.app-root .task-title.task-title.task-title { font-size: 16px; font-weight: 600; }
.app-root .task-sub.task-sub { font-size: 14px; color: #A9B4CC; }

/* v3 tightening to mockup proportions */
.app-root .calendar-section.calendar-section { padding-top: calc(52px + env(safe-area-inset-top)); }
.app-root .hero-title.hero-title { font-size: 34px; line-height: 38px; margin: 2px 0 2px; }
.app-root .hero-sub.hero-sub { font-size: 15px; }
.app-root .day-tabs.day-tabs.day-tabs { margin: 14px 0 10px; }
.app-root .day-tab.day-tab.day-tab { min-height: 56px; }
.app-root .day-tab-date.day-tab-date { font-size: 19px; }
/* Persistent "today" marker: accent text + a short accent bar at the top of today's tab, kept when another day is selected
   (selected = filled blue pill; today-not-selected = accent text/bar, no fill). */
.app-root .day-tab .day-tab-today { position: absolute; top: 5px; left: 50%; width: 14px; height: 3px; margin-left: -7px; border-radius: 2px; background: #5B8CFF; box-shadow: 0 0 6px rgba(91,140,255,.7); }
.app-root .day-tab--selected .day-tab-today { background: rgba(255,255,255,.9); box-shadow: none; }
.app-root .day-tab--today:not(.day-tab--selected) .day-tab-name, .app-root .day-tab--today:not(.day-tab--selected) .day-tab-date.day-tab-date.day-tab-date { color: #7FA6FF; }
html[data-theme="light"] .app-root .day-tab--today:not(.day-tab--selected) .day-tab-date.day-tab-date, html[data-theme="light"] .app-root .day-tab--today:not(.day-tab--selected) .day-tab-name { color: #2F6BFF !important; }
.app-root .progress-top.progress-top { min-height: 104px; padding: 12px 12px 10px; }
.app-root .progress-ring.progress-ring { width: 84px; height: 84px; }
.app-root .foot-item { padding: 10px 14px; }
.app-root .task-list-header.task-list-header { padding: 12px 0 8px; }
.app-root .task-count-label.task-count-label { font-size: 28px; line-height: 32px; }
.app-root .toggle-visibility.toggle-visibility { width: 44px; min-width: 44px; height: 44px; min-height: 44px; }
.app-root .task-card.task-card.task-card { min-height: 58px; padding: 8px 8px 8px 4px; }
.app-root .task-card--next.task-card--next.task-card--next { min-height: 72px; }
.app-root .tasks-list.tasks-list > * + * { margin-top: 7px; }
.app-root .task-cat { width: 36px; height: 36px; font-size: 16px; border-radius: 10px; }
.app-root .task-title.task-title.task-title { font-size: 15px; line-height: 20px; }
.app-root .task-sub.task-sub { font-size: 13px; }
.app-root .task-upnext { font-size: 10px; }

/* ══ Mobile UI fixes: task-card controls, smooth reorder, bottom bar alignment ══ */
/* 1) Right-hand controls: one aligned row [repeat][play][more], pinned top-right; the points badge is small so it never changes the row height */
.app-root .task-right.task-right.task-right { top: 8px; right: 6px; height: 44px; display: flex; align-items: center; justify-content: flex-end; gap: 2px; }
.app-root .task-repeat-wrap { display: flex; align-items: center; justify-content: center; width: 32px; height: 44px; }
.app-root .task-repeat.task-repeat { width: 32px; height: 36px; padding: 0; display: inline-flex; align-items: center; justify-content: center; font-size: 16px; line-height: 1; opacity: .6; }
.app-root .task-repeat.task-repeat--on { opacity: 1; }
.app-root .task-play-wrap { position: relative; display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; flex: 0 0 44px; }
.app-root .task-play.task-play.task-play { width: 44px; height: 44px; }
.app-root .task-pts.task-pts { position: static; display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; background: rgba(245,197,66,.16); font-size: 11px; line-height: 14px; pointer-events: none; white-space: nowrap; }
.app-root .task-more.task-more.task-more { width: 32px; height: 44px; flex: 0 0 32px; }
.app-root .task-body > .task-upnext, .app-root .task-body > .task-title-row, .app-root .task-body > .task-sub { padding-right: 122px; }
.app-root .task-avatar.task-avatar.task-avatar { width: 22px; margin-right: -6px; -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
@media (max-width: 400px) {
  .app-root .task-more.task-more.task-more { width: 32px; }
  .app-root .task-body > .task-upnext, .app-root .task-body > .task-title-row, .app-root .task-body > .task-sub { padding-right: 118px; }
}
/* 2) Smooth reorder (useSmoothReorder): transforms are written inline by JS; CSS only styles lift/settle.
   No CSS transition targets transform on list items outside JS control, so nothing fights the drag loop. */
.app-root .tasks-list > * { position: relative; }
.app-root.reorder-active .tasks-list > * { animation: none !important; }
.app-root .tasks-list.reorder-live { user-select: none; -webkit-user-select: none; }
.app-root .tasks-list > .reorder-lift { box-shadow: 0 16px 36px rgba(0,0,0,.45), 0 0 0 1px rgba(124,156,255,.35); cursor: grabbing; }
.app-root .tasks-list > .reorder-settle { animation: reorderSettle .5s cubic-bezier(0.22,1,0.36,1) !important; }
@keyframes reorderSettle {
  0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(124,156,255,.55); }
  35% { transform: scale(1.012); box-shadow: 0 0 0 4px rgba(124,156,255,.28); }
  65% { transform: scale(.996); }
  100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(124,156,255,0); }
}
@media (prefers-reduced-motion: reduce) { .app-root .tasks-list > .reorder-settle { animation: none !important; } }
.app-root .drag-handle { touch-action: none; }
/* 3) Bottom area: stats bar centered in a tidy grid, fab bar aligned to the same 16px gutters, safe-area aware */
.app-root .stats-bar.stats-bar.stats-bar { flex-wrap: wrap; gap: 8px 0; padding: 10px; }
.app-root .stats-bar .stat { flex: 1 1 0; min-width: 0; justify-content: center; text-align: center; padding: 2px 6px; }
.app-root .stats-bar .stat > div { min-width: 0; }
.app-root .stats-bar .wrap-btn { flex: 1 0 100%; justify-content: center; margin-top: 2px; min-height: 44px; }
@media (min-width: 768px) { .app-root .stats-bar .wrap-btn { flex: 0 0 auto; margin: 0 0 0 8px; } .app-root .stats-bar .stat { justify-content: flex-start; text-align: left; } .app-root .stats-bar.stats-bar.stats-bar { flex-wrap: nowrap; } }
.app-root .done-section, .app-root .sched { padding-left: 0; padding-right: 0; }
.app-root .fab-group.fab-group { left: 0; right: 0; padding-left: max(16px, calc((100vw - 560px) / 2 + 16px)); padding-right: max(16px, calc((100vw - 560px) / 2 + 16px)); padding-top: var(--sp-4, 16px); padding-bottom: calc(12px + env(safe-area-inset-bottom)); gap: 12px; justify-content: center; align-items: center; pointer-events: none; }
.app-root .fab-group.fab-group > * { pointer-events: auto; }
.app-root .content-wrap.content-wrap { padding-bottom: calc(150px + env(safe-area-inset-bottom)); }
/* In the tab shell, .app-shell--tabs already pads for the tab bar + floating buttons: no second 150px gap under Scheduled. */
.app-shell--tabs .app-root .content-wrap.content-wrap { padding-bottom: 12px; }
/* Animated background sits behind the content (z -1): the page/shell backgrounds go transparent so the same #070D1C html background shows through. */
/* !important beats index.html's inline launch-flash <body style=background>; html keeps #070D1C underneath. */
/* Weather canvas (fixed, z -1) must fall over the header picture too, starting at its top edge: drop the picture just under it. Text/cards stay above (z 1). */
.app-root.has-bg-anim .hero-scene.hero-scene { z-index: -2; }
body:has(.app-root.has-bg-anim), body:has(.app-root.has-bg-anim) #app { background: transparent !important; }
.app-shell.app-shell--home:has(.app-root.has-bg-anim), .app-root.has-bg-anim.has-bg-anim { background: transparent; }
/* Status-bar scrim: scrolled content (e.g. the streak line) never shows under the notch / Dynamic Island. */
.app-root .safe-top-scrim { position: fixed; top: 0; left: 0; right: 0; height: env(safe-area-inset-top, 0px); z-index: 59; pointer-events: none;
  background: linear-gradient(180deg, #070D1C 0%, #070D1C 78%, rgba(7,13,28,.0) 100%); }

/* ══ Compact task cards v2: title + actions on row 1, category · estimate · points on row 2, extras on one truncated line ══ */
.app-root .task-card.task-card.task-card { min-height: 0; padding: 6px 6px 6px 4px; gap: 6px; }
.app-root .task-card--next.task-card--next.task-card--next { min-height: 0; }
.app-root .task-cat.task-cat { width: 30px; height: 30px; font-size: 13px; border-radius: 9px; }
.app-root .task-avatar.task-avatar.task-avatar { height: 44px; }
.app-root .task-check.task-check.task-check { width: 44px; height: 44px; margin: 0 -6px; font-size: 22px; }
.app-root .task-left.task-left.task-left { gap: 2px; }
.app-root .task-repeat-wrap.task-repeat-wrap { width: 0; height: 0; position: absolute; right: 0; top: 44px; }
.app-root .task-edit.task-edit { width: 44px; height: 44px; margin: 0; border: 0; background: none; color: #A78BFA; font-size: 13px; border-radius: 10px; }
.app-root .task-edit--open.task-edit--open { background: #7c3aed; color: #fff; }
.app-root .task-right.task-right.task-right { top: 2px; right: 2px; gap: 0; }
.app-root .task-more.task-more.task-more { width: 44px; flex: 0 0 44px; }
.app-root .task-body.task-body.task-body { row-gap: 2px; column-gap: 6px; }
.app-root .task-body > .task-upnext, .app-root .task-body > .task-title-row { padding-right: 134px; }
.app-root .task-body > .task-title-row { min-height: 22px; }
.app-root .task-body > .task-sub.task-sub { order: 2 !important; flex: 0 0 auto; padding-right: 0; font-size: 12.5px; }
.app-root .task-body > .task-chips.task-chips { order: 3; flex: 0 1 auto; flex-wrap: wrap; }
.app-root .task-body > .task-meta-row.task-meta-row { order: 4; flex: 0 0 auto; }
.app-root .task-body > .task-extras { order: 5; flex: 0 0 100%; }
.app-root .task-pts.task-pts { padding: 1px 6px; font-size: 10.5px; }
.app-root .task-body .chip { line-height: 16px; padding: 0 6px; font-size: 11px; }
.app-root .task-upnext { line-height: 12px; }
.app-root .task-title-row .task-private, .app-root .task-title-row .task-repeat-badge { border: 0; padding: 0; margin: 0; font-size: 12px; text-transform: none; }
.app-root .importance-btn.importance-btn::before { inset: -12px -15px; }
/* ══ Calm task cards v3 (2026-10-28): styling only. Collapsed = check · title · time/estimate · deadline · priority · points · timer.
   Secondary details (category tile, repeat/private badges, attachments, subtasks, notes/labels/reminder line) move to the details
   sheet (tap the card); the inline editor (pencil in ⋯ / long-press / title tap) still shows everything. No field markup or behavior changed. ══ */
.app-root .task-card.task-card.task-card { padding: 12px 6px 12px 4px; gap: 8px; border-radius: 16px; background: var(--c-surface); }
.app-root .task-card--next.task-card--next.task-card--next { background: linear-gradient(90deg, rgba(47,111,255,.14), var(--c-surface) 55%); box-shadow: none; }
.app-root .task-card:not(:has(.task-expand)) :is(.task-cat, .task-repeat-toggle, .task-repeat-badge, .task-private, .task-attachment, .task-extras, .task-edit, .task-chips:has(.chip--subtasks)) { display: none !important; }
/* collapsed: timer + ⋯ stack in one narrow right column; only the title row yields to it, meta lines use the full width */
.app-root .task-card:not(:has(.task-expand)) .task-body.task-body.task-body { padding-right: 46px; min-height: 52px; }
.app-root .task-card:not(:has(.task-expand)) .task-body > :is(.task-upnext, .task-title-row, .task-sub) { padding-right: 0; }
.app-root .task-card:not(:has(.task-expand)) .task-title.task-title.task-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; text-overflow: ellipsis; word-break: normal; overflow-wrap: anywhere; }
.app-root .task-card:not(:has(.task-expand)) .importance-btn[aria-pressed="false"] { display: none; }
.app-root .task-card:not(:has(.task-expand)) .task-right.task-right.task-right { top: 6px; right: 4px; flex-direction: column; height: auto; gap: 0; }
.app-root .task-card:not(:has(.task-expand)) .task-right .task-more.task-more.task-more { width: 44px; height: 26px; min-height: 26px; flex: 0 0 26px; position: relative; }
.app-root .task-card:not(:has(.task-expand)) .task-right .task-more::after { content: ""; position: absolute; inset: -6px 0 -12px; } /* keeps a ~44px tap target */
.app-root .task-body.task-body.task-body { row-gap: 4px; column-gap: 10px; }
.app-root .task-title.task-title.task-title { font-size: 16px; line-height: 22px; font-weight: 600; }
.app-root .task-upnext.task-upnext { font-size: 10.5px; line-height: 14px; margin-bottom: 1px; }
/* one quiet meta line: plain text items separated by space, no pills/borders */
.app-root .task-body > .task-sub.task-sub { font-size: 13px; color: var(--c-text-2); }
.app-root .task-body .chip.chip { background: none; border: 0; padding: 0; line-height: 18px; font-size: 13px; font-weight: 500; color: var(--c-text-2); opacity: 1; }
.app-root .task-body .task-chips.task-chips { column-gap: 10px; }
.app-root .task-body .chip--high.chip--high { color: var(--c-danger-text, #f87171); font-weight: 600; }
.app-root .task-body .chip--medium.chip--medium { color: var(--c-warn-text, #fbbf24); font-weight: 600; }
.app-root .task-body .chip--due.chip--due { color: var(--c-accent-text, #7fb0ff); }
.app-root .task-body .chip--overdue.chip--overdue { color: var(--c-danger-text, #f87171); font-weight: 600; }
.app-root .task-pts.task-pts.task-pts { background: none; padding: 0; font-size: 12.5px; font-weight: 600; line-height: 18px; color: #E0B23A; }
.app-root .task-status.task-status { font-size: 10.5px; line-height: 18px; }
.app-root .task-card:not(:has(.task-expand)) .task-check.task-check.task-check { align-self: flex-start; margin-top: -4px; }
.app-root .task-card:not(:has(.task-expand)) .task-left.task-left.task-left { align-self: flex-start; }
html[data-theme="light"] .app-root .task-pts.task-pts.task-pts { color: #A87A00; }
html[data-theme="light"] .app-root .task-body .chip--due.chip--due { color: #2754C5; }
/* Voice button sits bottom-left above the footer tab bar; the global Create-task FAB is bottom-right. */
.app-root .fab-group.fab-group.fab-group--voice-only { left: max(16px, calc((100vw - 540px) / 2 + 16px)); right: auto; width: auto; padding: 0; background: none; bottom: calc(var(--tabbar-h, 64px) + 14px + env(safe-area-inset-bottom)); }
</style>
