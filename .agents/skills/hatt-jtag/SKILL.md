---
name: hatt-jtag
description: Identify and, where the device and authorization permit, use a JTAG debug interface on an authorized target board, keeping each step conditioned on the measurement the previous step produced; not for fault injection, protection bypass, or a target outside the named scope.
---

# JTAG interface identification and access

A JTAG chain is read one ordered step at a time. Connecting before the TAP is
identified, or at the wrong signal level, yields a dead session or a damaged
board with nothing recorded to say which step was skipped. Every step below
names what the previous step must have produced; a step whose input is missing
is a stop, not a guess.

## Preconditions

Record each of these before touching the board. A missing answer means the
chain stops at the first step that needs it.

- Authorization: a written scope naming the board, the debug header, and what
  reads are permitted. A device you own is not automatically in scope if it
  carries data or firmware you were not asked to access.
- The board's documented interface voltage and the logic level of the SoC
  (`1.8 V`, `3.3 V`, or unknown). Unknown here means step 2 is the first step
  that must produce an answer, not something to assume.
- Whether the debug interface is left enabled by the vendor, disabled by an
  eFuse/OTP bit, or unknown. This decides what step 5 can promise.

## Steps

### 1. Locate the header pins on the board, not the connector type

Identify the physical pad group the schematic, silkscreen, or teardown
documents as the debug header, and record its pin count, pitch, and whether a
connector is populated. Do not identify the pinout from connector shape alone:
the ten-pin, fourteen-pin, and twenty-pin layouts share a silhouette.

Produce: a pin map with numbered pads, the source document that established
each pad's identity, and the pads still unnamed. Pads with no source stay
`unknown` and are what step 2 resolves.

### 2. Confirm the interface voltage before connecting anything

Measure or read from the schematic the logic level on the pads step 1 named.
Where the board uses a level shifter, record which side of it the header sits
on. An adapter set to a different reference voltage drives the target's inputs
out of spec.

Produce: one measured or documented voltage per pad group, and the reference
voltage the adapter must be set to. If the measurement disagrees with the
documentation, the measurement wins and the discrepancy is a finding.

### 3. Narrow the pads to the TAP signals with a bounded probe

With a ground reference from step 1 and the level from step 2, probe candidate
pads with a current-limited adapter: identify TCK, TMS, TDI, TDO, TRST, and
SRST by what they do when driven, not by position. Stop at the first signal
that cannot be identified without driving a pad the schematic does not name.

Produce: a named TAP connection (which pad is TCK, TMS, TDI, TDO, optional
TRST/SRST), plus the pads driven during probe and the observed response for
each. A pad that is unnamed after probing remains unknown and is reported as
such, not wired.

### 4. Read the chain IDCODE before issuing any other command

Connect only the pads step 3 named and read the chain's IDCODE (IR length and
device count). A chain that returns an IDCODE is now identified; compare it with
the SoC's documented value. A chain that returns all-zero, all-one, or a stable
but undocumented IDCODE is a step-4 stop: record which, and do not proceed to
memory reads.

Produce: the observed IDCODE(s), the count of devices in the chain, and whether
each matches the documented SoC. A mismatch is a finding and stops the chain.

### 5. Decide whether memory access is inside the authorization

Only after step 4 matched does step 5 apply. Re-read the precondition on
authorization: does it name the address ranges or the contents you would read?
If the interface is disabled by an OTP bit, or the scope does not name the
ranges, the chain ends here as "identified, access not authorized" — a complete
result, not a partial one.

Produce, only when authorized: the address ranges read, the read method
(through the TAP, through a debug monitor, or other), and the artifact each read
went into. Record which reads were refused by the device and which by the scope.

## Evidence

For each finding, record:

- The board and header identifier, the source document for the pin map, and the
  pads left unknown.
- The measured voltage, the adapter's configured reference, and any
  documentation/measurement disagreement.
- The observed IDCODE and device count, and whether they matched the SoC.
- For any memory read: the range, method, artifact, and the scope statement that
  authorized it — or the stated reason access was out of scope.
- The step that stopped the chain for a board that did not complete it.

Do not retain firmware images, keys, or identifiers from a device outside the
named scope, even when the TAP answered.

## Completion

Finished means every step-1 pad is either identified with the source that
established it, or reported unknown; the voltage was measured or documented
and the adapter matched it; the IDCODE was read and compared; and memory access
either happened within a named scope or was explicitly refused with the step
that refused it. An IDCODE read on a chain whose voltage was never confirmed is
an incomplete chain, not a successful one.
