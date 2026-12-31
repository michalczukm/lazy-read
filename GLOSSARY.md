# lazy-read

lazy-read lets each reader collect public web articles in a private library across their devices.

## Language

**Article**:
A piece of writing saved from a public web page. Older libraries can also contain plain-text notes.
_Avoid_: Post, story

**Library**:
The reader's private collection of saved **Articles**, including the **Inbox** and the **Archive**.

**Local mode**:
The reader keeps the **Library** on one device without a server account. The collection is available only on that device.
_Avoid_: Offline mode, guest session

**Cloud mode**:
The reader connects the **Library** to a private account for access across devices. Changes are saved on the current device first.
_Avoid_: Online mode

**Library backup**:
A portable copy of the **Library** including saved **Articles**, illustrations, reading priorities and **Reading progress**.
_Avoid_: List of links

**Inbox**:
All saved **Articles** outside the **Archive**. Each appears once, either in **Up next** or in **Recently saved**.
_Avoid_: Queue, feed

**Up next**:
The optional, manually ordered selection of **Articles** at the top of the **Inbox**.
_Avoid_: Separate reading list, playlist

**Recently saved**:
The remaining **Articles** in the **Inbox**, newest first. New saves enter here without displacing **Up next**.

**Archive**:
Saved **Articles** the reader has deliberately set aside. An archived **Article** can return to the **Inbox**.
_Avoid_: Finished, deleted

**Reading progress**:
The reader's place in an **Article**, independent of its priority or presence in the **Archive**.

**Time remaining**:
The estimated minutes needed to finish an **Article** from the reader's current paragraph. For a new **Article** this equals the full reading time.

**Original**:
The publisher's web page for a linked **Article**. Pasted text has no **Original**.
_Avoid_: Source view

**Reader view**:
A presentation of the saved text and illustrations of an **Article**.
_Avoid_: Zen mode, focus mode, read mode

**Preferred dark theme**:
The dark theme the reader returns to when switching from Light. Choosing Light leaves this preference intact.

**Fuzzy search**:
A title search across the **Library** that tolerates typos and omitted Polish diacritics.
