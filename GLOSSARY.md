# lazy-read

lazy-read lets one reader collect public web articles and switch between a quiet reading experience and the publisher's page.

## Language

**Article**:
A piece of writing published on the web.
_Avoid_: Post, story

**Library**:
The reader's private collection of saved **Articles**, including both the **Queue** and the **Archive**.

**Local mode**:
The reader keeps the **Library** on one device without a server account. The collection is available only on that device.
_Avoid_: Offline mode, guest session

**Cloud mode**:
The reader connects the **Library** to a private account for access across devices. Changes are saved on the current device first.
_Avoid_: Online mode

**Library backup**:
A portable copy of the **Library** including the saved articles, illustrations, queue order, archive and **Reading progress**.
_Avoid_: List of links

**Queue**:
The ordered list of **Articles** the reader wants to read. The reader controls the order.
_Avoid_: Feed, inbox

**Archive**:
Saved **Articles** the reader has deliberately moved out of the **Queue**. An archived **Article** can return to the **Queue**.
_Avoid_: Finished, deleted

**Reading progress**:
The reader's place in an **Article**, independent of whether the **Article** is in the **Queue** or the **Archive**.

**Original**:
The publisher's web page for an **Article**.
_Avoid_: Source view

**Reader view**:
A presentation of an **Article** focused on its content, without the navigation and promotions of the **Original**.
_Avoid_: Zen mode, focus mode, read mode

**Fuzzy search**:
A title search across the **Queue** and **Archive** that tolerates typos and omitted Polish diacritics.
