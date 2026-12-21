import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(process.argv[2] ?? defaultRoot)
const configRoot = resolve(process.argv[3] ?? defaultRoot)
const repository = 'zihunyeyu/lcg-workshop'
const shaPattern = /^sha256:[a-f0-9]{64}$/
const idPattern = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/
const loginPattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/
const releaseToken = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/
const approvedAssociations = new Set(['OWNER', 'COLLABORATOR'])

const readJson = (filename) => JSON.parse(readFileSync(filename, 'utf8'))
const digest = (buffer) => 'sha256:' + createHash('sha256').update(buffer).digest('hex')
function identity(entry) {
  const fields = [entry.game, entry.packId, entry.version, entry.sha256, entry.download]
  if (entry.coverArchiveSha256 !== undefined) fields.push(entry.coverArchiveSha256)
  return JSON.stringify(fields)
}

export function verifyReview(receipt, pull, reviews, reviewedReceipt, reviewedReport) {
  const same = (first, second) => first?.toLowerCase() === second?.toLowerCase()
  if (same(receipt.author, receipt.reviewer) || same(pull.user?.login, receipt.reviewer)) {
    throw Error('The pack author, submitting account, and independent reviewer must be distinguished')
  }

  const latest = [...reviews]
    .reverse()
    .find((review) => same(review.user?.login, receipt.reviewer) && review.state !== 'COMMENTED')
  if (
    latest?.state !== 'APPROVED' ||
    latest.commit_id !== pull.head.sha ||
    !approvedAssociations.has(latest.author_association)
  ) {
    throw Error('A repository owner or collaborator must approve the final pull request commit')
  }
  if (digest(reviewedReceipt) !== receipt.receiptSha256 || digest(reviewedReport) !== receipt.reportSha256) {
    throw Error('The review must cover the exact receipt and report at the approved commit')
  }
}

export function verifySignedReview(receipt, bytes, signature, trustedReviewers) {
  if (receipt.author.toLowerCase() === receipt.reviewer.toLowerCase()) {
    throw Error('The producer and independent reviewing agent must have distinct identities')
  }
  const approved = trustedReviewers.find(
    (item) => item.id === receipt.reviewer && item.keyId === receipt.reviewKey,
  )
  if (!approved) throw Error('Unknown or unauthorized independent review key')
  const publicKey = createPublicKey(approved.publicKey)
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    signature.length !== 64 ||
    !verify(null, bytes, publicKey, signature)
  ) {
    throw Error('The independent review signature does not match the exact receipt')
  }
}

async function github(route) {
  const headers = { accept: 'application/vnd.github+json' }
  if (process.env.GITHUB_TOKEN) headers.authorization = 'Bearer ' + process.env.GITHUB_TOKEN
  const response = await fetch('https://api.github.com/repos/' + repository + '/' + route, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw Error('GitHub review verification failed with HTTP ' + response.status)
  return response.json()
}

async function allReviews(number) {
  const reviews = []
  for (let page = 1; page <= 30; page += 1) {
    const part = await github('pulls/' + number + '/reviews?per_page=100&page=' + page)
    reviews.push(...part)
    if (part.length < 100) return reviews
  }
  throw Error('Too many review records to verify automatically')
}

async function reviewedFile(relative, sha) {
  const { type, encoding, content } = await github('contents/' + relative + '?ref=' + sha)
  if (type !== 'file' || encoding !== 'base64') throw Error('Review evidence must be a regular file')
  return Buffer.from(content, 'base64')
}

async function checkReceipt(entry, currentPr, trustedReviewers) {
  const { game, packId, sha256 } = entry
  const releaseIdentity = digest(identity(entry)).slice(7)
  const base = 'reviews/' + game + '/' + packId + '/' + sha256.slice(7) + '/' + releaseIdentity
  const receiptPath = base + '.json'
  const reportPath = base + '.md'
  if (!existsSync(join(root, receiptPath)))
    throw Error('Missing independent review receipt for ' + identity(entry))

  const bytes = readFileSync(join(root, receiptPath))
  const receipt = JSON.parse(bytes)
  if (
    identity(receipt) !== identity(entry) ||
    receipt.decision !== 'passed' ||
    typeof receipt.author !== 'string' ||
    !releaseToken.test(receipt.author) ||
    typeof receipt.reviewer !== 'string' ||
    !releaseToken.test(receipt.reviewer) ||
    receipt.report !== reportPath ||
    !shaPattern.test(receipt.reportSha256)
  ) {
    throw Error('Invalid independent review receipt for ' + identity(entry))
  }

  const report = readFileSync(join(root, reportPath))
  if (!report.toString('utf8').trim() || digest(report) !== receipt.reportSha256) {
    throw Error('Missing or changed independent review report for ' + identity(entry))
  }
  if (receipt.reviewKey !== undefined) {
    if (
      typeof receipt.reviewKey !== 'string' ||
      !releaseToken.test(receipt.reviewKey) ||
      receipt.pullRequest !== undefined
    ) {
      throw Error('Use exactly one independent review attestation method')
    }
    const signature = readFileSync(join(root, base + '.sig'), 'utf8').trim()
    if (!/^[a-zA-Z0-9+/]{86}==$/.test(signature)) throw Error('Invalid Ed25519 signature encoding')
    verifySignedReview(receipt, bytes, Buffer.from(signature, 'base64'), trustedReviewers)
    return
  }

  const number = receipt.pullRequest
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    !loginPattern.test(receipt.author) ||
    !loginPattern.test(receipt.reviewer)
  ) {
    throw Error('GitHub approval requires the pull request number and both GitHub account names')
  }
  const pull = await github('pulls/' + number)
  if (pull.base.ref !== 'main' || (!pull.merged && number !== currentPr)) {
    throw Error('The receipt must reference a pull request targeting the workshop main branch')
  }
  if (!/^[a-f0-9]{40}$/.test(pull.head.sha)) throw Error('Invalid reviewed Git commit')
  const [reviews, reviewedReceipt, reviewedReport] = await Promise.all([
    allReviews(number),
    reviewedFile(receiptPath, pull.head.sha),
    reviewedFile(reportPath, pull.head.sha),
  ])
  verifyReview({ ...receipt, receiptSha256: digest(bytes) }, pull, reviews, reviewedReceipt, reviewedReport)
}

function isDevelopmentTestFile(filename) {
  return /^(?:\.?development-test\.json$|development-test-only--)/i.test(filename)
}

function checkPublicationTree(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    if (item.name === '.git') continue
    const filename = join(directory, item.name)
    if (isDevelopmentTestFile(item.name) || item.isSymbolicLink()) {
      throw Error('Private test marker or unsupported symlink in the publication tree: ' + filename)
    }
    if (item.isDirectory()) checkPublicationTree(filename)
  }
}

function downloadForLogic(entry) {
  if (
    typeof entry.sourceRepo !== 'string' ||
    typeof entry.releaseTag !== 'string' ||
    !entry.releaseTag ||
    typeof entry.download !== 'string' ||
    typeof entry.artifactSha256 !== 'string'
  ) {
    throw Error(
      'Logic MOD entries require a source repository, tag, direct archive URL, and artifact SHA-256',
    )
  }
  if (
    entry.repo !== undefined ||
    entry.tag !== undefined ||
    entry.installHint !== undefined ||
    entry.installCommand !== undefined ||
    entry.cliCommand !== undefined
  ) {
    throw Error('Logic MOD entries must use the default installation path for the reviewed source and tag')
  }
  const source = new URL(entry.sourceRepo)
  const archive = new URL(entry.download)
  const sourcePath = source.pathname.replace(/\/$/, '')
  const releasePath = sourcePath + '/releases/download/' + encodeURIComponent(entry.releaseTag) + '/'
  if (
    source.origin !== 'https://github.com' ||
    source.username ||
    source.password ||
    !/^\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(sourcePath) ||
    source.search ||
    source.hash ||
    archive.origin !== source.origin ||
    archive.username ||
    archive.password ||
    archive.search ||
    archive.hash ||
    !archive.pathname.startsWith(releasePath) ||
    !archive.pathname.slice(releasePath.length) ||
    archive.pathname.slice(releasePath.length).includes('/')
  ) {
    throw Error('The logic MOD archive must belong to the reviewed GitHub repository and release tag')
  }
  return JSON.stringify([entry.sourceRepo, entry.releaseTag, entry.download])
}

function isLocalDownload(download) {
  return typeof download === 'string' && /^packs\/[^/\\?#]+$/.test(download)
}

async function verifyRemoteArchive(url, sha) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw Error('External archive URLs must use HTTPS without credentials')
  }
  const response = await fetch(parsed, { signal: AbortSignal.timeout(40_000) })
  if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') {
    throw Error('Could not retrieve the reviewed external archive over HTTPS')
  }
  const hash = createHash('sha256')
  for await (const chunk of response.body) hash.update(chunk)
  if ('sha256:' + hash.digest('hex') !== sha) {
    throw Error('The external archive bytes differ from the independent review receipt')
  }
}

async function main() {
  const githubEvent = process.env.GITHUB_EVENT_PATH ? readJson(process.env.GITHUB_EVENT_PATH) : null
  const currentPr = githubEvent?.pull_request?.number
  // The trusted CI workflow supplies a separate base checkout for review configuration.
  if (currentPr && root === configRoot) {
    throw Error('Pull request publication checks require a separate trusted base checkout')
  }
  const approvedConfig = (filename) => readJson(join(configRoot, 'reviews', filename))
  const legacy = new Set(approvedConfig('legacy-packs.json').map(identity))
  const trustedReviewers = approvedConfig('trusted-reviewers.json')
  const catalog = readJson(join(root, 'catalog.json'))
  checkPublicationTree(join(root, 'games'))
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString('utf8').split('\0')
  if (tracked.some((filename) => filename.split('/').some(isDevelopmentTestFile))) {
    throw Error('Private development-test markers cannot be tracked in the public workshop')
  }

  const validatedArchivePaths = new Set()
  for (const game of catalog.games) {
    const feed = readJson(join(root, game.feed))
    const packsDir = join(root, 'games', game.slug, 'packs')
    if (existsSync(packsDir)) {
      const accepted = new Set(feed.packs.map((pack) => pack.fileSha256))
      const coverArchives = new Map(
        feed.logic
          .filter((pack) => pack.coverArchive)
          .map((pack) => [pack.coverArchive.path, pack.coverArchive.sha256]),
      )
      for (const item of readdirSync(packsDir, { withFileTypes: true })) {
        validatedArchivePaths.add('games/' + game.slug + '/packs/' + item.name)
        if (!item.isFile()) throw Error('Unlisted file in the public packs directory: ' + item.name)
        const archiveSha = digest(readFileSync(join(packsDir, item.name)))
        if (!accepted.has(archiveSha) && coverArchives.get('packs/' + item.name) !== archiveSha) {
          throw Error('Unlisted file in the public packs directory: ' + item.name)
        }
      }
    }
    const entries = []
    for (const pack of feed.packs) {
      for (const release of [pack, ...(pack.history ?? [])]) {
        entries.push({
          game: game.slug,
          packId: pack.id,
          version: release.version,
          sha256: release.fileSha256,
          download: release.download,
          remote: !isLocalDownload(release.download),
        })
      }
    }
    for (const pack of feed.logic) {
      entries.push({
        game: game.slug,
        packId: pack.id,
        version: pack.version,
        sha256: pack.artifactSha256,
        download: downloadForLogic(pack),
        remote: true,
        archive: pack.download,
        coverArchiveSha256: pack.coverArchive?.sha256,
      })
    }
    for (const entry of entries) {
      if (
        ![entry.game, entry.packId].every((value) => typeof value === 'string' && idPattern.test(value)) ||
        typeof entry.version !== 'string' ||
        !entry.version ||
        typeof entry.download !== 'string' ||
        !entry.download ||
        typeof entry.sha256 !== 'string' ||
        !shaPattern.test(entry.sha256) ||
        (entry.coverArchiveSha256 !== undefined && !shaPattern.test(entry.coverArchiveSha256))
      ) {
        throw Error('Missing or invalid publication identity for ' + JSON.stringify(entry))
      }
      if (legacy.has(identity(entry))) continue
      await checkReceipt(entry, currentPr, trustedReviewers)
      if (entry.remote) await verifyRemoteArchive(entry.archive ?? entry.download, entry.sha256)
    }
  }
  const archiveExtension = /\.(?:pack|zip|ypk|arkmod|tgz|tar|tar\.gz|7z|rar)$/i
  const strayArchive = tracked.find(
    (filename) => archiveExtension.test(filename) && !validatedArchivePaths.has(filename),
  )
  if (strayArchive) throw Error('Unlisted workshop archive: ' + strayArchive)
  console.log('Validated independent publication receipts')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
