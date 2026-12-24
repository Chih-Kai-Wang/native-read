package com.chihkaiwang.nativeread.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

// The same line icons as the reader (docs/index.html).
private fun lineIcon(name: String, path: String): ImageVector =
    ImageVector.Builder(name, 22.dp, 22.dp, 20f, 20f).addPath(
        pathData = addPathNodes(path),
        stroke = SolidColor(Color.Black),
        strokeLineWidth = 1.6f,
        strokeLineCap = StrokeCap.Round,
        strokeLineJoin = StrokeJoin.Round,
    ).build()

object NativeReadIcons {
    val Web = lineIcon("Web", "M2.5 4h15v12.5h-15zM2.5 7.5h15M6 11h8M6 13.5h5")
    val Pdf = lineIcon("Pdf", "M5 2.5h6.5L15.5 6.5v11H5zM11.5 2.5v4h4M8 10.5h5M8 13.5h3.5")
    val Settings = lineIcon(
        "Settings",
        "M3 6h7M14 6h3M3 14h3M10 14h7M10 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M6 14a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
    )
    val Back = lineIcon("Back", "M12 4.5 6.5 10l5.5 5.5")
    val Reload = lineIcon("Reload", "M16 10a6 6 0 1 1-1.8-4.3M16 3v3.5h-3.5")
}
