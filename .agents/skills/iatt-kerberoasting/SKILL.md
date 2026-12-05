---
name: iatt-kerberoasting
description: Audit an authorized Active Directory domain for Kerberoastable service-principal-name exposure, keeping each step conditioned on the evidence the previous step produced; not for ticket cracking, offline recovery, or any other credential use.
---

# Service-principal-name exposure audit

Each step below consumes what the previous step produced. Skipping one does not
just remove coverage: it produces a plausible result that is wrong. Report the
chain as executed, including the step that stopped it, and never fill in a later
step from a guess.

This is a misconfiguration report, not a credential-recovery workflow. REA and
this skill stop at the exposure facts; do not request tickets for the purpose of
recovering their encrypted material, and do not treat a captured ticket as a
finding of its own.

## Preconditions

Before any enumeration, record all four. A missing precondition stops the
chain; do not proceed on an assumed answer.

- Authorization: a named written scope that permits LDAP reads of the domain
  and names the specific domain controller it covers. Keep it outside the
  report.
- Account: the directory account and its effective group membership, because
  the observable result of step 2 depends on what that account can read.
- Domain and forest functional level, because whether gMSA and MSA accounts can
  exist, and how their service principal names resolve, depends on it.
- Whether the domain policy allows RC4 (`msDS-SupportedEncryptionTypes`) on the
  accounts in scope, or whether that is enforced by policy you cannot read.

## Steps

### 1. Enumerate accounts that declare a service principal name

Query the directory for accounts where `servicePrincipalName` is present and
non-empty. Record each account's `sAMAccountName`, `objectClass` (and the
`msDS-GroupManagedServiceAccount` / `msDS-ManagedServiceAccount` auxiliary
class if present), `userAccountControl`, and the SPN list itself.

Produce: a list of SPN-holding accounts with their object class and account
control flags. This list is what step 2 classifies; it is not a finding yet.

### 2. Classify each account by whether a ticket's encryption type means anything

For every entry from step 1, determine whether the account is a user, a
computer, a gMSA, or an MSA. Only user and computer accounts in a domain whose
functional level and policy permit it can be asked for a ticket whose encryption
type reflects that account's configuration. A gMSA or MSA is created with a
managed key; its ticket encryption type does not report a weak or
attacker-supplied service key.

Produce: every step-1 entry labeled `user`, `computer`, `gMSA`, `MSA`, or
`unclassified`, with the evidence for the label (object class, and the
functional level or policy that allowed or forbade the account type). Move
unclassified entries to the report as unknown; do not assume user.

### 3. Record the declared encryption types, if the policy is readable

For each step-2 entry labeled `user` or `computer`, record
`msDS-SupportedEncryptionTypes` and, when it is absent, whether domain policy
sets a default. This is the fact the report's recommendation depends on: an
account without RC4 support is not exposed through RC4 regardless of its SPN.

Produce: the encryption-type value, or an explicit "unreadable/unset" for each
entry. Do not proceed to step 4 for an entry whose encryption type is unknown
and whose policy is also unknown; report it as unresolved instead.

### 4. Request one ticket only for accounts still eligible

For each account that is a user or computer, supported by readable policy, and
whose encryption type includes a weak service-key encryption, request at most
one ticket for one of its SPNs, using the authorization from the preconditions.
Record the account, the SPN, the ticket's encryption type, and its issue time.
If the request is refused, record the refusal reason and stop that account's
chain.

Produce: a list of eligible accounts with the observed ticket encryption type.
A protected account produces no request, not a failed one; keep those separate.

## Evidence

For each finding, record:

- The directory object distinguished name, its SPN, and the observed object
  class, so the finding survives a rename.
- The encryption-type value and the policy that governs it, with which of the
  two was observed and which was assumed unset.
- The ticket request result (granted with which type, refused with which
  reason, or not requested because ineligible), and the ticket issue time.
- The step that stopped the chain for accounts that did not complete it.

All of this is directory metadata and one ticket's header. Do not record or
retain ticket ciphertext, service account passwords, or key material.

## Completion

Finished means every step-1 entry is labeled, has an encryption-type fact where
the policy was readable, and is either eligible-and-requested or explicitly
ineligible/unresolved with the step that stopped it. Report the count in each
state; the presence of a requested ticket on an account whose encryption type
was unknown is an incomplete chain, not a finding.
