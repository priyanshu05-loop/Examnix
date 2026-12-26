<script setup lang="ts">
import { ref, watch } from "vue"
import { errorText, instituteApi } from "./api"

// Who can sign in to the institute: owners, admins, teachers and viewers.
const props = defineProps<{ instituteId: string; isOwner: boolean }>()
const emit = defineEmits<{ "open-teachers": [] }>()

type Role = "OWNER" | "ADMIN" | "CONDUCTOR" | "VIEWER"
type MemberSummary = {
  id: string
  role: Role
  status: "ACTIVE" | "REVOKED"
  user: { id: string; email: string; name: string }
}

const error = ref("")
const members = ref<MemberSummary[]>([])
const inviteEmail = ref("")
const inviteRole = ref<"CONDUCTOR" | "VIEWER" | "ADMIN">("VIEWER")
const inviteBusy = ref(false)
const inviteMessage = ref("")

async function loadMembers() {
  try {
    members.value = (await instituteApi<{ members: MemberSummary[] }>(props.instituteId, "/members")).members
  } catch (reason) {
    error.value = errorText(reason)
  }
}

async function inviteMember() {
  inviteBusy.value = true
  error.value = ""
  inviteMessage.value = ""
  try {
    const result = await instituteApi<{ email: string }>(props.instituteId, "/invitations", { method: "POST", body: { email: inviteEmail.value, role: inviteRole.value } })
    inviteMessage.value = `Invitation sent to ${result.email}.`
    inviteEmail.value = ""
    await loadMembers()
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    inviteBusy.value = false
  }
}

async function updateMember(member: MemberSummary, changes: { role?: Role; status?: "ACTIVE" | "REVOKED" }) {
  if (changes.status === "REVOKED" && !window.confirm(`Remove ${member.user.name}'s access to this institute? You can restore it later.`)) return
  error.value = ""
  try {
    await instituteApi(props.instituteId, `/members/${encodeURIComponent(member.id)}`, { method: "PATCH", body: changes })
  } catch (reason) {
    error.value = errorText(reason)
  }
  await loadMembers()
}

watch(() => props.instituteId, () => {
  members.value = []
  error.value = inviteMessage.value = ""
  void loadMembers()
}, { immediate: true })
</script>

<template>
  <section class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="team-heading">
    <h2 id="team-heading" class="font-display text-2xl font-bold">Team access</h2>
    <p class="mt-1 max-w-[65ch] text-sm text-ink/65">Admins run the institute with you. Viewers can only see results. To add a teacher with classes and pay, use the <button class="font-bold text-pen underline" @click="emit('open-teachers')">Teachers page</button>.</p>
    <p v-if="error" class="mt-3 text-sm text-redmargin" role="alert">{{ error }}</p>
            <form class="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]" @submit.prevent="inviteMember">
              <input v-model.trim="inviteEmail" required type="email" maxlength="254" placeholder="colleague@example.com" class="min-h-[42px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
              <select v-model="inviteRole" class="min-h-[42px] rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="CONDUCTOR">Teacher</option><option value="VIEWER">Viewer</option><option v-if="isOwner" value="ADMIN">Admin</option></select>
              <button :disabled="inviteBusy" class="min-h-[42px] rounded-lg bg-pen px-4 text-sm font-bold text-white disabled:opacity-50">{{ inviteBusy ? "Sending…" : "Invite" }}</button>
            </form>
            <p v-if="inviteMessage" class="mt-2 text-sm text-correct" role="status">{{ inviteMessage }}</p>
            <div class="mt-4 divide-y divide-ink/[0.06]">
              <div v-for="member in members" :key="member.id" class="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span class="min-w-0 truncate">{{ member.user.name }} <small class="text-ink/45">{{ member.user.email }}</small></span>
                <div class="flex shrink-0 items-center gap-2">
                  <select :value="member.role" class="min-h-[44px] rounded border border-ink/10 bg-paper px-2 text-sm" aria-label="Member role" @change="updateMember(member, { role: ($event.target as HTMLSelectElement).value as Role })">
                    <option value="CONDUCTOR">Teacher</option>
                    <option value="VIEWER">Viewer</option>
                    <option v-if="isOwner" value="ADMIN">Admin</option>
                    <option v-if="member.role === 'OWNER'" value="OWNER">Owner</option>
                  </select>
                  <button class="min-h-[44px] px-2 text-sm font-bold text-redmargin" @click="updateMember(member, { status: member.status === 'ACTIVE' ? 'REVOKED' : 'ACTIVE' })">{{ member.status === "ACTIVE" ? "Revoke" : "Restore" }}</button>
                </div>
              </div>
            </div>
  </section>
</template>
