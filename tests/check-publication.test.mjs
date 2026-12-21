import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyReview, verifySignedReview } from '../tools/check-publication.mjs'

const receiptBytes = Buffer.from('receipt')
const reportBytes = Buffer.from('report')
const sha256 = (buffer) => 'sha256:' + createHash('sha256').update(buffer).digest('hex')
const receipt = {
  author: 'pack-author',
  reviewer: 'workshop-reviewer',
  receiptSha256: sha256(receiptBytes),
  reportSha256: sha256(reportBytes),
}
const pull = { user: { login: 'pack-submitter' }, head: { sha: 'a'.repeat(40) } }
const approval = {
  user: { login: 'Workshop-Reviewer' },
  state: 'APPROVED',
  commit_id: pull.head.sha,
  author_association: 'COLLABORATOR',
}

test('accepts distinct, platform-confirmed final-commit approval of exact evidence', () => {
  verifyReview(receipt, pull, [approval], receiptBytes, reportBytes)
})

test('rejects self-approval, untrusted approval, stale or revoked approval and changed evidence', () => {
  function verify(receiptOverride, reviews, bytes = receiptBytes, report = reportBytes) {
    return () => verifyReview({ ...receipt, ...receiptOverride }, pull, reviews, bytes, report)
  }
  assert.throws(verify({ author: 'WORKSHOP-REVIEWER' }, [approval]), /independent reviewer/)
  assert.throws(verify({ reviewer: 'pack-submitter' }, [approval]), /independent reviewer/)
  assert.throws(verify({}, []), /must approve/)
  assert.throws(verify({}, [{ ...approval, author_association: 'NONE' }]), /must approve/)
  assert.throws(verify({}, [{ ...approval, commit_id: 'b'.repeat(40) }]), /must approve/)
  assert.throws(verify({}, [approval, { ...approval, state: 'DISMISSED' }]), /must approve/)
  assert.throws(verify({}, [approval], Buffer.from('changed')), /exact receipt/)
  assert.throws(verify({}, [approval], receiptBytes, Buffer.from('changed')), /exact receipt/)
})

test('supports independent AI attestations submitted by a single GitHub account', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const review = { ...receipt, author: 'producer-ai', reviewer: 'reviewer-ai', reviewKey: 'reviewer-1' }
  const serialized = Buffer.from(JSON.stringify(review))
  const signature = sign(null, serialized, privateKey)
  const approved = [
    {
      id: review.reviewer,
      keyId: review.reviewKey,
      publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
    },
  ]
  verifySignedReview(review, serialized, signature, approved)
  assert.throws(() => verifySignedReview(review, serialized, signature, []), /unauthorized/)
  assert.throws(() => verifySignedReview(review, reportBytes, signature, approved), /signature/)
  assert.throws(
    () => verifySignedReview({ ...review, author: review.reviewer }, serialized, signature, approved),
    /distinct identities/,
  )
})

test('publication CLI binds approvals to archives, release identities and separately managed keys', (t) => {
  const proposed = mkdtempSync(join(tmpdir(), 'workshop-proposed-'))
  const trusted = mkdtempSync(join(tmpdir(), 'workshop-trusted-'))
  t.after(() => {
    rmSync(proposed, { recursive: true, force: true })
    rmSync(trusted, { recursive: true, force: true })
  })

  function write(root, relative, data) {
    const file = join(root, relative)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  }

  function writeJson(root, relative, data) {
    write(root, relative, JSON.stringify(data))
  }

  const git = spawnSync('git', ['init', '-q'], { cwd: proposed, encoding: 'utf8' })
  assert.equal(git.status, 0, git.stderr)

  const cli = fileURLToPath(new URL('../tools/check-publication.mjs', import.meta.url))
  const keys = generateKeyPairSync('ed25519')
  const approvedKeys = [
    {
      id: 'reviewer-ai',
      keyId: 'review-01',
      publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }),
    },
  ]
  const eventFile = join(proposed, 'event.json')
  writeJson(proposed, 'event.json', { pull_request: { number: 1 } })
  writeJson(trusted, 'reviews/legacy-packs.json', [])
  writeJson(trusted, 'reviews/trusted-reviewers.json', [])
  writeJson(proposed, 'reviews/trusted-reviewers.json', approvedKeys)
  writeJson(proposed, 'catalog.json', { games: [{ slug: 'game', feed: 'games/game/workshop.json' }] })

  const data = Buffer.from('approved archive')
  const release = {
    game: 'game',
    packId: 'example',
    version: '0.1.0',
    sha256: sha256(data),
    download: 'packs/example.pack',
  }

  function setFeed(current, bytes, history = []) {
    const versions = history.map((previous) => ({
      version: previous.version,
      fileSha256: previous.sha256,
      download: previous.download,
    }))
    write(proposed, 'games/game/packs/example.pack', bytes)
    writeJson(proposed, 'games/game/workshop.json', {
      packs: [
        {
          id: current.packId,
          version: current.version,
          fileSha256: current.sha256,
          download: current.download,
          history: versions,
        },
      ],
      logic: [],
    })
  }

  function signedReview(publication, decision) {
    const { game, packId, version, sha256: digest, download } = publication
    const fields = [game, packId, version, digest, download]
    if (publication.coverArchiveSha256) fields.push(publication.coverArchiveSha256)
    const identity = JSON.stringify(fields)
    const base = 'reviews/' + game + '/' + packId + '/' + digest.slice(7) + '/' + sha256(identity).slice(7)
    const report = 'Synthetic independent review'
    const receiptBytes = Buffer.from(
      JSON.stringify({
        ...publication,
        author: 'author-ai',
        reviewer: 'reviewer-ai',
        reviewKey: 'review-01',
        decision,
        report: base + '.md',
        reportSha256: sha256(report),
      }),
    )
    write(proposed, base + '.md', report)
    write(proposed, base + '.json', receiptBytes)
    write(proposed, base + '.sig', sign(null, receiptBytes, keys.privateKey).toString('base64'))
  }

  function verifyCli(expected, preload) {
    const args = preload ? ['--import', preload] : []
    const outcome = spawnSync(process.execPath, [...args, cli, proposed, trusted], {
      cwd: proposed,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_EVENT_PATH: eventFile },
    })
    if (expected) {
      assert.equal(outcome.status, 1, outcome.stdout)
      assert.match(outcome.stderr, expected)
    } else {
      assert.equal(outcome.status, 0, outcome.stderr)
    }
  }

  setFeed(release, data)
  verifyCli(/Missing independent review receipt/)
  signedReview(release, 'rejected')
  verifyCli(/Invalid independent review receipt/)
  signedReview(release, 'passed')
  verifyCli(/Unknown or unauthorized independent review key/)
  writeJson(trusted, 'reviews/trusted-reviewers.json', approvedKeys)
  verifyCli()

  const next = { ...release, version: '0.2.0' }
  setFeed(next, data, [release])
  verifyCli(/Missing independent review receipt/)
  signedReview(next, 'passed')
  verifyCli()

  const changed = Buffer.from('replacement archive')
  setFeed({ ...next, sha256: sha256(changed) }, changed, [release, next])
  verifyCli(/Missing independent review receipt/)

  const remote = { ...next, download: 'HTTPS://example.test/archive' }
  setFeed(remote, data, [release, next])
  signedReview(remote, 'passed')
  write(
    proposed,
    'fake-network.mjs',
    `
    globalThis.fetch = async url => {
      const response = new Response('replacement archive')
      Object.defineProperty(response, 'url', { value: url.href })
      return response
    }
  `,
  )
  verifyCli(/external archive bytes differ/, join(proposed, 'fake-network.mjs'))

  setFeed(next, data, [release])
  write(proposed, 'games/game/packs/DEVELOPMENT-TEST-ONLY--example.pack', data)
  verifyCli(/Private test marker/)
  rmSync(join(proposed, 'games/game/packs/DEVELOPMENT-TEST-ONLY--example.pack'))
  write(proposed, 'games/game/packs/example/development-test.json', '{}')
  verifyCli(/Private test marker/)
  rmSync(join(proposed, 'games/game/packs/example'), { recursive: true })

  const sourceRepo = 'https://github.com/example/demo'
  const releaseTag = 'v0.1.0'
  const download = sourceRepo + '/releases/download/' + releaseTag + '/demo.zip'
  const coverBytes = Buffer.from('associated cover archive')
  const coverPath = 'packs/example.pack'
  const coverArchive = { path: coverPath, sha256: sha256(coverBytes) }
  const logic = {
    id: release.packId,
    version: release.version,
    sourceRepo,
    releaseTag,
    download,
    artifactSha256: sha256(changed),
    coverArchive,
  }
  write(proposed, 'games/game/' + coverPath, coverBytes)
  writeJson(proposed, 'games/game/workshop.json', { packs: [], logic: [logic] })
  const logicIdentity = {
    ...release,
    sha256: logic.artifactSha256,
    download: JSON.stringify([sourceRepo, releaseTag, download]),
  }
  signedReview(logicIdentity, 'passed')
  verifyCli(/Missing independent review receipt/, join(proposed, 'fake-network.mjs'))
  signedReview({ ...logicIdentity, coverArchiveSha256: coverArchive.sha256 }, 'passed')
  verifyCli(undefined, join(proposed, 'fake-network.mjs'))
  write(proposed, 'games/game/' + coverPath, Buffer.from('unreviewed replacement cover'))
  verifyCli(/Unlisted file in the public packs directory/, join(proposed, 'fake-network.mjs'))
})
